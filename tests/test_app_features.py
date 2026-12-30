import io
import base64
import json

import pytest
from PIL import Image, ImageOps

from app import app, image_store, LOOKS


def make_upload(width=80, height=40, image_format="PNG"):
    image = Image.new("RGB", (width, height), color=(120, 80, 40))
    stream = io.BytesIO()
    image.save(stream, image_format)
    stream.seek(0)
    return stream


def test_metadata_reports_uploaded_image_details():
    app.config["TESTING"] = True
    image_store.clear()

    with app.test_client() as client:
        upload = client.post(
            "/upload",
            data={"file": (make_upload(), "sample.png")},
            content_type="multipart/form-data",
        )
        assert upload.status_code == 200

        response = client.get("/metadata")
        data = response.get_json()

        assert response.status_code == 200
        assert data["width"] == 80
        assert data["height"] == 40
        assert data["format"] == "PNG"
        assert data["file_size"] > 0


def test_export_supports_format_quality_and_resize_options():
    app.config["TESTING"] = True
    image_store.clear()

    with app.test_client() as client:
        client.post(
            "/upload",
            data={"file": (make_upload(), "sample.png")},
            content_type="multipart/form-data",
        )

        response = client.post(
            "/export",
            json={
                "settings": {},
                "export_options": {
                    "format": "webp",
                    "quality": 80,
                    "width": 20,
                    "height": 10,
                },
            },
        )

        assert response.status_code == 200
        assert response.mimetype == "image/webp"

        exported = Image.open(io.BytesIO(response.data))
        assert exported.size == (20, 10)
        assert exported.format == "WEBP"


def test_sample_can_be_edited_without_replacing_the_uploaded_image():
    with app.test_client() as client:
        page = client.get("/")
        assert page.status_code == 200
        assert b"Patagonia.png" in page.data
        assert client.get("/metadata").status_code == 400

        upload = client.post("/upload", data={"file": (make_upload(), "my photo.png")}).get_json()
        assert b"my photo.png" in client.get("/").data
        preview = client.get("/preview?source=sample&rotation=90")
        assert preview.status_code == 200
        assert Image.open(io.BytesIO(preview.data)).size == (1024, 1536)
        export = client.post("/export", json={
            "source": "sample",
            "settings": {"rotation": 90},
            "export_options": {"width": 512},
        })
        assert Image.open(io.BytesIO(export.data)).size == (512, 768)
        assert client.get("/metadata").get_json()["filename"] == upload["filename"]


def test_rejected_import_keeps_the_current_photo():
    with app.test_client() as client:
        client.post("/upload", data={"file": (make_upload(), "first.png")})
        bad_file = client.post("/upload", data={"file": (io.BytesIO(b"not a photo"), "broken.jpg")})
        assert bad_file.status_code == 400
        assert bad_file.get_json()["error"]
        assert client.get("/metadata").get_json()["name"] == "first.png"
        assert client.get("/preview").status_code == 200


def test_stale_tab_cannot_preview_or_download_a_different_photo():
    with app.test_client() as client:
        old = client.post("/upload", data={"file": (make_upload(), "first.png")}).get_json()
        client.post("/upload", data={"file": (make_upload(), "second.png")})
        assert client.get("/preview", query_string={"source": old["filename"]}).status_code == 400
        assert client.post("/export", json={"source": old["filename"]}).status_code == 400


def test_phone_orientation_matches_across_metadata_preview_and_export():
    photo = Image.new("RGB", (80, 40), "blue")
    exif = photo.getexif()
    exif[274] = 6  # 90 degrees clockwise
    stream = io.BytesIO()
    photo.save(stream, "JPEG", exif=exif)
    stream.seek(0)
    with app.test_client() as client:
        data = client.post("/upload", data={"file": (stream, "phone.jpg")}).get_json()
        assert (data["width"], data["height"]) == (40, 80)
        preview = client.get("/preview?exposure=10")
        assert Image.open(io.BytesIO(preview.data)).size == (40, 80)
        export = client.post("/export", json={"settings": {}})
        assert Image.open(io.BytesIO(export.data)).size == (40, 80)


def test_looks_use_current_framing_and_reject_stale_sources():
    photo = Image.new("RGB", (80, 40), "blue")
    photo.paste("red", (0, 0, 40, 40))
    stream = io.BytesIO()
    photo.save(stream, "PNG")
    stream.seek(0)
    with app.test_client() as client:
        upload = client.post("/upload", data={"file": (stream, "two.png")}).get_json()
        geometry = {"rotation": 90, "flip_v": True,
                    "crop": {"x": 0, "y": 40, "width": 40, "height": 40}}
        params = {"geometry": json.dumps(geometry), "source": upload["filename"]}
        response = client.get("/looks.jpg", query_string=params)
        assert response.mimetype == "image/jpeg"
        sheet = Image.open(io.BytesIO(response.data))
        assert sheet.size == (192, 128 * len(LOOKS))
        red, _, blue = sheet.getpixel((96, 64))
        assert red > 245 and blue < 10
        mono = sheet.getpixel((96, 128 * list(LOOKS).index('Noir') + 64))
        assert max(mono) - min(mono) < 3
        client.post("/upload", data={"file": (make_upload(), "new.png")})
        assert client.get("/looks.jpg", query_string=params).status_code == 400
        assert client.get("/looks.jpg?geometry=bad").status_code == 400


def test_off_center_crop_matches_preview_and_lossless_export():
    photo = Image.linear_gradient("L").resize((100, 80)).convert("RGB")
    stream = io.BytesIO()
    photo.save(stream, "PNG")
    stream.seek(0)
    settings = {"rotation": 90, "flip_h": True,
                "crop": {"x": 11, "y": 22, "width": 25, "height": 50}}
    expected = ImageOps.mirror(photo.rotate(-90, expand=True)).crop((11, 22, 36, 72))
    with app.test_client() as client:
        client.post("/upload", data={"file": (stream, "gradient.png")})
        config = base64.b64encode(json.dumps(settings).encode()).decode()
        preview = client.get("/preview", query_string={"config": config})
        rendered = Image.open(io.BytesIO(preview.data))
        assert rendered.size == expected.size
        assert abs(rendered.getpixel((0, 0))[0] - expected.getpixel((0, 0))[0]) < 5
        export = client.post("/export", json={"settings": settings, "export_options": {"format": "png"}})
        assert Image.open(io.BytesIO(export.data)).tobytes() == expected.tobytes()


@pytest.mark.parametrize('crop', [
    {"x": -1, "y": 0, "width": 5, "height": 5},
    {"x": 0, "y": 5, "width": 80, "height": 36},
    {"x": 1, "y": 0, "width": 80, "height": 20},
    {"x": 0, "y": 0, "width": 0, "height": 20},
    {"x": 0.5, "y": 0, "width": 5, "height": 5},
    {},
])
def test_invalid_crop_rejected_by_every_renderer(crop):
    with app.test_client() as client:
        client.post("/upload", data={"file": (make_upload(), "photo.png")})
        settings = {"crop": crop}
        config = base64.b64encode(json.dumps(settings).encode()).decode()
        assert client.get("/preview", query_string={"config": config}).status_code == 400
        assert client.get("/looks.jpg", query_string={"geometry": json.dumps(settings)}).status_code == 400
        assert client.post("/export", json={"settings": settings}).status_code == 400
        assert client.post("/process", json={"settings": settings}).status_code == 400
