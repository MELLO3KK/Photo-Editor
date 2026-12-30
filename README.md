# PhotoEditor Pro - Professional Lightroom-Style Web Editor

![PhotoEditor Pro](https://img.shields.io/badge/PhotoEditor-Pro-blue?style=for-the-badge&logo=adobephotoshop)
![Flask](https://img.shields.io/badge/Flask-3.0-green?style=for-the-badge&logo=flask)
![NumPy](https://img.shields.io/badge/NumPy-1.26-blue?style=for-the-badge&logo=numpy)
![OpenCV](https://img.shields.io/badge/OpenCV-4.10-red?style=for-the-badge&logo=opencv)

**PhotoEditor Pro** is a high-performance, Flask-based professional photo editor that brings desktop-grade Lightroom-style controls to the web. It features high-precision backend processing using NumPy and OpenCV, a real-time bi-directional sync system, and a robust preset management engine.

---

## 🌟 Key Features

### 🎨 Professional Adjustments Engine
Powered by **NumPy** and **PIL** for lossless precision processing:
- **Exposure & Contrast**: Global exposure control with logarithmic gain and contrast enhancement.
- **Tone Control**: Fine-grained control over **Highlights, Shadows, Whites,** and **Blacks** using luminance masking.
- **Color Grading**: 
    - **White Balance**: Precise Temperature (Blue-Yellow) and Tint (Green-Magenta) adjustments.
    - **Smart Saturation**: **Vibrance** control that intelligently targets sub-saturated pixels.
    - **RGB Balancing**: Direct gain control for Red, Green, and Blue channels.
- **Presence & Detail**: 
    - **Clarity**: Local contrast enhancement using Gaussian-blurred masks.
    - **Dehaze**: Atmospheric scattering correction.
    - **Sharpness**: High-frequency detail reinforcement.
- **Creative Effects** *(NEW)*:
    - **Vignette**: Radial darkening effect to draw focus to the center of your image.
    - **Sepia**: Classic warm-toned vintage film look with adjustable intensity.

### 📋 Preset Management System
- **Preset Library**: Instant application of complex adjustment stacks.
- **Bulk Import/Export**: Highly portable JSON-based preset format.
- **Format Template**: Built-in template generator for creating custom preset packs.
- **Built-in Presets**: Includes "Neon Nights", "Desert Sun", "Moody Forest", and "Vintage Film" presets.

### ⚙️ Hybrid UX & Synchronization
- **Real-time Sync**: Bi-directional synchronization between UI sliders and a raw JSON configuration editor (powered by **CodeMirror**).
- **Hybrid Preview**: Instant local feedback combined with a debounced, high-fidelity backend preview for final accuracy.
- **History Stack**: Comprehensive Undo/Redo system tracking every adjustment.
- **Advanced Transformations**: Non-destructive 90° rotation and precision cropping.

---

## 🏗️ Technical Architecture

### Project Structure
```text
Photo-Editor/
├── app.py              # Flask Application (API & Routing)
├── processor.py        # Image Processing Engine (NumPy/OpenCV)
├── requirements.txt    # Project Dependencies
├── static/
│   ├── css/            # Vanilla CSS Styles
│   └── js/
│       └── editor.js   # Core Frontend Logic & Sync
├── templates/
│   └── index.html      # Main Application UI
├── tests/              # Pytest Suite
└── uploads/            # Temporary File Storage (Session-based)
```

### Technical Stack
- **Backend**: Python 3.9+, Flask, Pillow, NumPy, OpenCV-Python.
- **Frontend**: Vanilla JavaScript (ES6+), CodeMirror 5, CSS3 (Modern Flex/Grid).
- **Testing**: Pytest for core algorithm verification.

---

## 🚀 Quick Start

### 1. Environment Setup
```bash
# Clone the repository
git clone <repository-url>
cd Photo-Editor

# Create and activate virtual environment
python -m venv venv
.\venv\Scripts\activate  # Windows
source venv/bin/activate # macOS/Linux
```

### 2. Installation
```bash
pip install -r requirements.txt
```

### 3. Run the App
```bash
python app.py
```
Visit `http://localhost:5000` to start editing.

### Using the workspace

Start with the editable sample or import a JPEG, PNG, or WebP using **Import** or drag and drop. Refreshing the same tab restores your last committed settings and up to 100 undo and 100 redo steps when browser session storage is available. Imported originals live in server memory. Export your work before changing photos, closing the tab, or restarting the server.

- **Looks** previews seven styles and the original on your photo. On phones, swipe the strip to see more. Pick a look, set its intensity, then fine-tune the sliders. Manual adjustments keep the resulting values and exit intensity mode. Choosing another look replaces the adjustments but keeps your crop, rotation, and flips. **Original** clears the adjustments and keeps the framing.
- **Crop** (C) opens the full photo with a grid. Drag a corner to resize, drag inside to reposition, or choose an aspect ratio. With the frame focused, arrow keys move it, Ctrl or Command plus arrows resize it, and Shift increases the step to ten pixels. Select **Apply crop** to commit or Escape to cancel. To remove a crop, reopen it and select **Reset** followed by **Apply crop**.
- **Adjust** groups the sliders by Light, Color, Detail, Effects, and RGB balance. Double-click a slider to reset it. Exposure is in stops. Other sliders show changes relative to neutral. The JSON tab and saved presets retain the processor's original units.
- **Compare** lets you drag a divider across the photo. The original follows the same rotation, flips, and crop as the edited preview.
- Use **Ctrl+Z** and **Ctrl+Shift+Z** for undo and redo. On macOS use Command. Click the zoom percentage to toggle actual size and fit. Drag a zoomed photo to pan.
- **Export** offers JPEG, PNG, and WebP. Leave both dimensions blank to keep the edited size.

The bundled [sample photo](static/Patagonia.png) was made with the built-in image generation tool.

<details>
<summary>Sample photo prompt</summary>

Create a breathtaking professional travel and adventure landscape photograph, horizontal 3:2 landscape aspect ratio. A single distant hiker in a vivid burnt orange hooded jacket and black trousers, back to us, standing still on the tip of a dark textured rock outcrop in the lower middle of the frame, looking out into an IMMENSE wilderness. Hiker is small, about 12 percent of image height, unmistakable bright orange human silhouette. Sweeping layered dark blue-green ridges and towering rugged snow-streaked jagged Patagonian mountain peaks on both sides, framing a luminous winding turquoise glacial lake far down between them. At sunset the peaks catch exquisite warm copper light, with low mist gathering between the ridges softly backlit in a warm amber haze. Sky at top with streaky peach, pale apricot clouds against dusty slate blue. Beautiful cinematic complementary color grade, rich deep petrol teal shadows and luminous peach orange highlights. Crisp details in rocky foreground, depth, scale, believable natural atmosphere, fine film grain. Realistic professional outdoor editorial photo shot on full frame camera, natural and awe inspiring. No text, no graphics, no border, no logo, no watermark, no interface.

</details>

---

## 🔌 API Reference

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/` | GET | Main workspace UI. |
| `/upload` | POST | Uploads image and initializes session state. |
| `/process` | POST | Returns a processed temporary URL for the current settings. |
| `/looks.jpg` | GET | Renders a single sheet of 192 × 128 look thumbnails for the selected source and framing. |
| `/preview` | GET | Generates a high-precision backend preview image. |
| `/export` | POST | Downloads the edited image with the selected size, format, and quality. |
| `/clear` | POST | Flushes session data and temporary files. |

---

## 📜 Preset Format
Presets use a flat JSON structure for maximum portability:
```json
{
  "name": "Golden Hour",
  "desc": "Warm, high-contrast evening look",
  "settings": {
    "exposure": 30,
    "contrast": 210,
    "temperature": 150,
    "vibrance": 40,
    "sepia": 0,
    "vignette": 0
  }
}
```

---

## 🔧 Recent Improvements

### Performance Optimizations
- **Faster Previews**: Reduced preview JPEG quality to 85% for quicker loading without visible quality loss.
- **Optimized Process Exports**: Set process view quality to 92% for better balance between speed and fidelity.
- **Efficient RGB Processing**: Consolidated RGB channel gains into a single NumPy operation for faster color grading.

### Bug Fixes
- Fixed duplicate RGB channel application that could cause unexpected color shifts.
- Corrected syntax error in vignette calculation formula.

### New Features
- Added **Vignette** effect for creative edge darkening.
- Added **Sepia** tone effect for vintage looks.
- Added "Vintage Film" preset showcasing new creative effects.

---

*Built with precision for photographers and developers.*
