import io

from PIL import Image

from app import app, image_store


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
