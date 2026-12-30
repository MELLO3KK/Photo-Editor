import io
import json
import math
import os
import uuid
from pathlib import Path
from flask import Flask, render_template, request, jsonify, session, send_file
from werkzeug.utils import secure_filename
from processor import ImageProcessor, InvalidCrop, apply_geometry
from PIL import Image, ImageOps

app = Flask(__name__)
app.secret_key = os.urandom(24)

# In-memory storage for images (filename: bytes)
image_store = {}
SAMPLE_PATH = Path(app.static_folder) / 'Patagonia.png'
# Shared by the thumbnail renderer and the editor. Omitted settings are neutral.
LOOKS = {
    'Original': {},
    'Vivid': dict(contrast=225, saturation=270, vibrance=160, shadows=140, clarity=150),
    'Golden': dict(temperature=670, tint=90, shadows=240, sepia=250, contrast=224, saturation=235),
    'Glacier': dict(temperature=-510, saturation=145, shadows=240, highlights=-140, blue=540),
    'Noir': dict(saturation=0, contrast=265, exposure=60, clarity=340, vignette=200),
    'Faded': dict(contrast=158, saturation=142, sepia=210, blacks=280, highlights=-260),
    'Twilight': dict(temperature=-220, tint=680, red=570, blue=580, saturation=225, shadows=160),
    'Cinema': dict(contrast=235, saturation=175, tint=-380, temperature=-160, shadows=190, vignette=310),
}
ALLOWED_EXTENSIONS = {'png', 'jpg', 'jpeg', 'webp'}
EXPORT_FORMATS = {
    'jpeg': ('JPEG', 'image/jpeg', 'jpg'),
    'jpg': ('JPEG', 'image/jpeg', 'jpg'),
    'png': ('PNG', 'image/png', 'png'),
    'webp': ('WEBP', 'image/webp', 'webp'),
}

def allowed_file(filename):
    return '.' in filename and \
           filename.rsplit('.', 1)[1].lower() in ALLOWED_EXTENSIONS

def image_mimetype(filename):
    ext = filename.rsplit('.', 1)[-1].lower() if '.' in filename else 'jpg'
    return EXPORT_FORMATS.get(ext, EXPORT_FORMATS['jpg'])[1]

def normalize_settings(settings):
    defaults = ImageProcessor.get_default_settings()
    normalized = {**defaults, **(settings or {})}

    for key, default_value in defaults.items():
        if key == 'crop':
            continue
        if isinstance(default_value, bool):
            normalized[key] = bool(normalized.get(key))
            continue
        try:
            normalized[key] = float(normalized[key])
        except (ValueError, TypeError, KeyError):
            normalized[key] = default_value

    return normalized

def resize_to_fit(image, export_options):
    width = export_options.get('width')
    height = export_options.get('height')
    try:
        width = int(width) if width not in (None, '') else None
        height = int(height) if height not in (None, '') else None
    except (ValueError, TypeError):
        return image

    if (width is None or width <= 0) and (height is None or height <= 0):
        return image

    original_width, original_height = image.size
    if width is None or width <= 0:
        ratio = height / original_height
        width = max(1, round(original_width * ratio))
    elif height is None or height <= 0:
        ratio = width / original_width
        height = max(1, round(original_height * ratio))

    return image.resize((max(1, width), max(1, height)), Image.Resampling.LANCZOS)

def serialize_image(image, export_options=None):
    export_options = export_options or {}
    requested = str(export_options.get('format', 'jpeg')).lower()
    format_name, mimetype, extension = EXPORT_FORMATS.get(requested, EXPORT_FORMATS['jpeg'])

    image = resize_to_fit(image, export_options)
    if format_name in {'JPEG', 'WEBP'} and image.mode != 'RGB':
        image = image.convert('RGB')

    try:
        quality = int(export_options.get('quality', 95))
    except (ValueError, TypeError):
        quality = 95
    quality = min(100, max(1, quality))

    img_io = io.BytesIO()
    save_kwargs = {}
    if format_name in {'JPEG', 'WEBP'}:
        save_kwargs['quality'] = quality
    if format_name == 'JPEG':
        save_kwargs['optimize'] = True

    image.save(img_io, format_name, **save_kwargs)
    img_io.seek(0)
    return img_io, mimetype, extension

@app.route('/')
def index():
    defaults = ImageProcessor.get_default_settings()
    filename = session.get('original_file')
    if filename in image_store:
        photo = describe_image(filename)
    else:
        with Image.open(SAMPLE_PATH) as sample:
            photo = dict(name=SAMPLE_PATH.name, url='/static/' + SAMPLE_PATH.name,
                         width=sample.width, height=sample.height, format=sample.format,
                         file_size=SAMPLE_PATH.stat().st_size, sample=True)
    return render_template('index.html', photo=photo, defaults=defaults, looks=list(LOOKS.items()))


@app.errorhandler(InvalidCrop)
def invalid_crop(error):
    return jsonify(error=str(error)), 400

@app.route('/upload', methods=['POST'])
def upload_file():
    if 'file' not in request.files:
        return jsonify({'error': 'No file part'}), 400
    file = request.files['file']
    if file.filename == '':
        return jsonify({'error': 'No selected file'}), 400
    if file and allowed_file(file.filename):
        filename = secure_filename(f"{uuid.uuid4()}_{file.filename}")
        
        content = file.read()
        try:
            with Image.open(io.BytesIO(content)) as image:
                image.load()
        except (OSError, ValueError, Image.DecompressionBombError):
            return jsonify({'error': 'Could not read this image. Try a different file.'}), 400
        image_store[filename] = content
        
        # Initialize session state for this image
        session['original_file'] = filename
        session['display_name'] = file.filename
        session['history'] = [filename]
        session['history_index'] = 0
        
        return jsonify({
            'success': True,
            **describe_image(filename)
        })
    return jsonify({'error': 'Invalid file type'}), 400

@app.route('/process', methods=['POST'])
def process_image():
    data = request.json or {}
    settings = normalize_settings(data.get('settings', {}))
    
    original_filename = session.get('original_file')
    if not original_filename or original_filename not in image_store:
        return jsonify({'error': 'No image found'}), 404
        
    original_img = Image.open(io.BytesIO(image_store[original_filename]))
    
    # Process the image
    processed_img = ImageProcessor.apply_adjustments(original_img, settings)
    
    # Store processed image in memory temporarily if needed, 
    # but the current app architecture expects a URL to display.
    # We'll generate a temporary UUID for the processed image in memory.
    processed_filename = f"proc_{uuid.uuid4()}.jpg"
    
    img_io, _, _ = serialize_image(processed_img, {'format': 'jpeg', 'quality': 92})
    image_store[processed_filename] = img_io.getvalue()
    
    # Track this filename in session to allow access
    if 'history' not in session:
        session['history'] = []
    session['history'].append(processed_filename)
    session.modified = True
    
    return jsonify({
        'success': True,
        'url': f'/uploads/{processed_filename}',
        'filename': processed_filename
    })

@app.route('/uploads/<filename>')
def uploaded_file(filename):
    # Security: Ensure the image belongs to the current session
    allowed_images = list(session.get('history', []))
    if session.get('original_file'):
        allowed_images.append(session.get('original_file'))
        
    if filename not in image_store or filename not in allowed_images:
        return "Not found or unauthorized", 404
    
    return send_file(io.BytesIO(image_store[filename]), mimetype=image_mimetype(filename))

@app.route('/metadata')
def image_metadata():
    filename = session.get('original_file')
    if not filename or filename not in image_store:
        return jsonify({'error': 'No image uploaded'}), 400

    return jsonify(describe_image(filename))

def describe_image(filename):
    img = Image.open(io.BytesIO(image_store[filename]))
    width, height = img.size
    if img.getexif().get(274) in (5, 6, 7, 8):
        width, height = height, width
    return {
        'name': session.get('display_name', filename),
        'url': f'/uploads/{filename}',
        'filename': filename,
        'width': width,
        'height': height,
        'format': img.format or filename.rsplit('.', 1)[-1].upper(),
        'mode': img.mode,
        'megapixels': round((img.width * img.height) / 1_000_000, 2),
        'file_size': len(image_store[filename]),
    }

def editor_image(source):
    if source == 'sample':
        return Image.open(SAMPLE_PATH)
    filename = session.get('original_file')
    if filename in image_store and source in (None, filename):
        return Image.open(io.BytesIO(image_store[filename]))
    return None

@app.get('/looks.jpg')
def look_thumbnails():
    original = editor_image(request.args.get('source'))
    if original is None:
        return jsonify(error='No image found'), 400

    # Decode the original once and run the filters only on the small thumbnail.
    with original:
        try:
            geometry = json.loads(request.args.get('geometry', '{}'))
            if not isinstance(geometry, dict) or not math.isfinite(geometry.get('rotation', 0)):
                raise ValueError
        except (TypeError, ValueError, OverflowError):
            return jsonify(error='Invalid geometry'), 400
        framed = apply_geometry(ImageOps.exif_transpose(original), geometry)
        tile = ImageOps.fit(framed, (192, 128), method=Image.Resampling.LANCZOS).convert('RGB')
    sheet = Image.new('RGB', (tile.width, tile.height * len(LOOKS)))
    for index, settings in enumerate(LOOKS.values()):
        sheet.paste(ImageProcessor.apply_adjustments(tile, settings.copy()), (0, index * tile.height))
    stream, mimetype, _ = serialize_image(sheet, {'quality': 90})
    return send_file(stream, mimetype=mimetype)


@app.route('/preview')
def preview_image():
    original_img = editor_image(request.args.get('source'))
    if original_img is None:
        return "No image uploaded", 400
        
    # Extract settings from query parameters or a JSON config
    config_param = request.args.get('config')
    if config_param:
        import base64
        try:
            settings = json.loads(base64.b64decode(config_param).decode('utf-8'))
        except Exception:
            settings = ImageProcessor.get_default_settings()
    else:
        # Use defaults from processor
        settings = ImageProcessor.get_default_settings()
        
        # Override with query parameters if present
        for key in settings:
            if key in request.args:
                try:
                    settings[key] = float(request.args.get(key))
                except (ValueError, TypeError):
                    pass
    
    # Ensure all relevant settings are floats (especially if from config JSON)
    defaults = ImageProcessor.get_default_settings()
    for k in defaults:
        if k in settings and k != 'crop':
            try:
                settings[k] = float(settings[k])
            except (ValueError, TypeError):
                pass
    
    processed_img = ImageProcessor.apply_adjustments(original_img, settings)
    
    # Return image directly with optimized quality for faster previews
    img_io, mimetype, _ = serialize_image(processed_img, {'format': 'jpeg', 'quality': 85})
    return send_file(img_io, mimetype=mimetype)

@app.route('/export', methods=['POST'])
def export_image():
    data = request.json or {}
    settings = normalize_settings(data.get('settings', {}))
    export_options = data.get('export_options', {})
    original_img = editor_image(data.get('source'))
    
    if original_img is None:
        return jsonify({'error': 'No image to export'}), 400
        
    processed_img = ImageProcessor.apply_adjustments(original_img, settings)
    
    img_io, mimetype, extension = serialize_image(processed_img, export_options)
    
    return send_file(
        img_io,
        mimetype=mimetype,
        as_attachment=True,
        download_name=f'edited_image.{extension}'
    )

@app.route('/clear', methods=['POST'])
def clear_session():
    # Remove from memory store
    original = session.get('original_file')
    if original and original in image_store:
        del image_store[original]
        
    # Remove any history items from store
    for item in session.get('history', []):
        if item in image_store:
            del image_store[item]

    session.pop('original_file', None)
    session.pop('display_name', None)
    session.pop('history', None)
    session.pop('history_index', None)
    return jsonify({'success': True})

if __name__ == '__main__':
    app.run(debug=True)
