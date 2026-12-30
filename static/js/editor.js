(() => {
    const $ = id => document.getElementById(id);
    const data = JSON.parse($('editorData').textContent);
    const DEFAULTS = data.defaults;
    const PRESETS_STORAGE_KEY = 'photoEditor.presets.v2';
    const DRAFT_STORAGE_KEY = 'photoEditor.draft.v1';

    const builtinPresets = [
        {
            name: "Neon Nights",
            desc: "Vibrant city vibes with deep blues and neons",
            settings: {
                exposure: 10, brightness: 180, contrast: 240,
                highlights: -50, shadows: 40, blacks: -20,
                temperature: -120, tint: 80, vibrance: 60, saturation: 240,
                clarity: 20
            }
        },
        {
            name: "Desert Sun",
            desc: "Warm, high-contrast look for golden hour",
            settings: {
                exposure: 30, contrast: 210,
                highlights: 60, shadows: -20,
                temperature: 150, tint: 20, vibrance: 40, saturation: 220,
                clarity: 15, dehaze: 10
            }
        },
        {
            name: "Moody Forest",
            desc: "Subdued colors with rich greens and cool shadows",
            settings: {
                exposure: -20, brightness: 170, contrast: 210,
                highlights: -80, shadows: 60, whites: -10, blacks: 20,
                temperature: 20, tint: -40, vibrance: -20, saturation: 160,
                clarity: 25
            }
        },
        {
            name: "Vintage Film",
            desc: "Classic film look with warm sepia and vignette",
            settings: {
                exposure: -10, contrast: 180, brightness: 190,
                temperature: 80, vibrance: -30, saturation: 170,
                sepia: 400, vignette: 350, clarity: 10
            }
        },
        {
            name: "Clean Reset",
            desc: "Original unedited photo settings",
            settings: { ...DEFAULTS }
        }
    ];



    let photo = data.photo;
    let state = { ...DEFAULTS };
    let activeLook = null;
    let history = [];
    let historyIndex = 0;
    let presets = loadPresets();
    const source = () => photo.sample ? 'sample' : photo.filename;
    const preview = $('mainPreview');
    const viewport = $('viewport');
    const comparison = $('compareLayer');
    const controls = [...document.querySelectorAll('[data-param]')];
    const looks = new Map(data.looks);
    const lookButtons = [...document.querySelectorAll('[data-look]')];
    $('lookList').style.setProperty('--sheet-height', looks.size * 100 + '%');
    const geometry = ({rotation, flip_h, flip_v, crop}) => ({rotation, flip_h, flip_v, crop});
    const editor = CodeMirror($('jsonEditorContainer'), {
        mode: 'application/json', lineNumbers: true, tabSize: 2,
        lineWrapping: true, screenReaderLabel: 'Photo settings JSON'
    });

    let toastTimer;
    function notify(message) {
        clearTimeout(toastTimer);
        $('toast').textContent = message;
        $('toast').hidden = false;
        toastTimer = setTimeout(() => $('toast').hidden = true, 3500);
    }

    // Keep the processor's original units in JSON and presets. Center the UI
    // sliders at neutral, including controls with asymmetric gain ranges.
    function scale(key, positive) {
        if (key === 'exposure') return 200; // stops
        if (DEFAULTS[key] === 200) return positive ? 8 : 2;
        if (DEFAULTS[key] === 100) return positive ? 4 : 1;
        return DEFAULTS[key] === 500 ? 5 : 10;
    }

    function syncControls() {
        for (const row of controls) {
            const key = row.dataset.param;
            const delta = state[key] - DEFAULTS[key];
            const value = Number((delta / scale(key, delta > 0)).toFixed(3));
            row.classList.toggle('changed', delta !== 0);
            for (const input of row.querySelectorAll('input')) {
                if (input.type !== 'number' || document.activeElement !== input) input.value = value;
            }
        }
        $('flipHorizontal').setAttribute('aria-pressed', state.flip_h);
        $('flipVertical').setAttribute('aria-pressed', state.flip_v);
        $('cropBtn').setAttribute('aria-pressed', !!state.crop);
        $('cropBtn').title = state.crop ? 'Edit crop (C)' : 'Crop photo (C)';
        $('undoBtn').disabled = historyIndex === 0;
        $('redoBtn').disabled = historyIndex === history.length - 1;
        $('jsonStatus').textContent = 'Settings synced';
        $('jsonStatus').classList.remove('error');
        const {width, height} = dimensions(state);
        $('imageDimensions').textContent = width + ' × ' + height + ' px';
        syncLooks();
    }

    function syncLooks() {
        const selection = activeLook?.name ??
            (controls.every(row => state[row.dataset.param] === DEFAULTS[row.dataset.param]) ? 'Original' : null);
        for (const button of lookButtons) {
            button.setAttribute('aria-pressed', button.dataset.look === selection);
        }
        $('lookAmount').hidden = !activeLook;
        if (activeLook) {
            $('lookName').textContent = activeLook.name;
            $('strength').value = activeLook.strength;
            $('strengthValue').value = activeLook.strength + '%';
        }
        const query = new URLSearchParams({source: source(), geometry: JSON.stringify(geometry(state))});
        $('lookList').style.setProperty('--sheet', 'url("/looks.jpg?' + query + '")');
    }

    function applyLook(name, strength, record) {
        const next = {...DEFAULTS, ...geometry(state)};
        for (const [key, target] of Object.entries(looks.get(name))) {
            next[key] += (target - DEFAULTS[key]) * strength / 100;
        }
        update(next, {record, look: name === 'Original' ? null : {name, strength}});
    }
    for (const button of lookButtons) {
        button.onclick = () => applyLook(button.dataset.look, 100, true);
    }
    $('strength').oninput = () => applyLook(activeLook.name, +$('strength').value, false);
    $('strength').onchange = () => applyLook(activeLook.name, +$('strength').value, true);

    // Keep a bounded window around the current edit for refresh recovery.
    // Only the settings and source identifier go into per-tab storage.
    function saveDraft() {
        const start = Math.max(0, historyIndex - 100);
        const entries = history.slice(start, historyIndex + 101);
        try {
            sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({
                source: source(), entries, index: historyIndex - start
            }));
        } catch { /* Editing still works without browser storage. */ }
    }

    function restoreDraft() {
        try {
            const draft = JSON.parse(sessionStorage.getItem(DRAFT_STORAGE_KEY));
            if (draft?.source !== source() || !Number.isInteger(draft.index) || !draft.entries[draft.index]) return false;
            const entries = draft.entries.map(entry => {
                const {state, look} = JSON.parse(entry);
                if (look && (!looks.has(look.name) || !Number.isInteger(look.strength)
                    || look.strength < 0 || look.strength > 100)) throw Error('Invalid look');
                return JSON.stringify({state: readSettings(state), look});
            });
            history = entries;
            historyIndex = draft.index;
            stepHistory(0);
            return true;
        } catch {
            return false;
        }
    }

    function update(next, {record = true, fromCode = false, look = null} = {}) {
        state = next;
        activeLook = look;
        const snapshot = JSON.stringify({state, look});
        if (record && snapshot !== history[historyIndex]) {
            history.splice(historyIndex + 1);
            history.push(snapshot);
            historyIndex = history.length - 1;
            saveDraft();
        }
        if (!fromCode) editor.setValue(JSON.stringify(state, null, 2));
        syncControls();
        renderPreview();
        if (!$('presetsTab').hidden) renderPresets();
    }

    function stepHistory(step) {
        if (!history[historyIndex + step]) return;
        historyIndex += step;
        const {state, look} = JSON.parse(history[historyIndex]);
        update(state, {record: false, look});
        if (step) saveDraft();
    }

    $('undoBtn').onclick = () => stepHistory(-1);
    $('redoBtn').onclick = () => stepHistory(1);
    $('resetAllBtn').onclick = () => update({ ...DEFAULTS });
    document.addEventListener('keydown', event => {
        if (event.target.matches('input:not([type=range]), textarea, select') || document.querySelector('dialog[open]')) return;
        if (event.key === 'Escape') setCompare(false);
        if (event.key.toLowerCase() === 'c' && !event.ctrlKey && !event.metaKey && !event.altKey) $('cropBtn').click();
        if (!(event.ctrlKey || event.metaKey)) return;
        const key = event.key.toLowerCase();
        if (key === 'z' || key === 'y') {
            event.preventDefault();
            stepHistory(event.shiftKey || key === 'y' ? 1 : -1);
        }
    });

    for (const row of controls) {
        const key = row.dataset.param;
        const number = row.querySelector('input[type=number]');
        const range = $(key);
        if (key === 'sepia') range.min = '0';
        if (key === 'exposure') {
            range.min = '-5';
            range.max = '5';
            range.step = '0.01';
        }
        number.min = range.min;
        number.max = range.max;
        const apply = (input, record) => {
            const value = Math.max(+range.min, Math.min(+range.max, input.valueAsNumber));
            if (Number.isFinite(value)) {
                update({...state, [key]: DEFAULTS[key] + value * scale(key, value > 0)}, {record});
            }
        };
        range.oninput = () => apply(range, false);
        range.onchange = () => apply(range, true);
        range.ondblclick = () => update({...state, [key]: DEFAULTS[key]});
        number.onfocus = () => number.select();
        number.oninput = () => apply(number, false);
        number.onblur = () => update({...state}, {look: activeLook});
        number.onkeydown = event => {
            if (event.key === 'Enter') number.blur();
        };
    }
    for (const heading of document.querySelectorAll('.heading')) {
        const group = $(heading.getAttribute('aria-controls'));
        heading.onclick = () => {
            group.hidden = !group.hidden;
            heading.setAttribute('aria-expanded', !group.hidden);
        };
        heading.nextElementSibling.onclick = () => {
            const next = {...state};
            for (const row of group.querySelectorAll('[data-param]')) {
                next[row.dataset.param] = DEFAULTS[row.dataset.param];
            }
            update(next);
        };
    }

    function dimensions(settings) {
        if (settings.crop) return settings.crop;
        if (settings.rotation % 180 === 0) return photo;
        if (settings.rotation % 90 === 0) return {width: photo.height, height: photo.width};
        // The JSON editor also accepts arbitrary rotation. Pillow expands the
        // transformed bounds out to the nearest whole pixels on both sides.
        const angle = settings.rotation * Math.PI / 180;
        const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
        const expand = (w, h) => 2 * Math.ceil((w + w*c + h*s) / 2) - w;
        return {width: expand(photo.width, photo.height), height: expand(photo.height, photo.width)};
    }
    function rotate(delta) {
        // The processor flips after rotation. Swap the axes to rotate what is visible.
        const next = {...state, rotation: (state.rotation + delta + 360) % 360,
            flip_h: state.flip_v, flip_v: state.flip_h};
        if (state.crop) {
            const {x, y, width, height} = state.crop;
            const bounds = dimensions({...state, crop: null});
            const clockwise = delta > 0;
            next.crop = {
                x: clockwise ? bounds.height - y - height : y,
                y: clockwise ? x : bounds.width - x - width,
                width: height, height: width
            };
        }
        update(next, {look: activeLook});
    }
    function flip(axis) {
        const next = {...state, [axis]: !state[axis]};
        if (state.crop) {
            const {width, height} = dimensions({...state, crop: null});
            const crop = {...state.crop};
            if (axis === 'flip_h') crop.x = width - crop.x - crop.width;
            else crop.y = height - crop.y - crop.height;
            next.crop = crop;
        }
        update(next, {look: activeLook});
    }
    $('rotateLeft').onclick = () => rotate(-90);
    $('rotateRight').onclick = () => rotate(90);
    $('flipHorizontal').onclick = () => flip('flip_h');
    $('flipVertical').onclick = () => flip('flip_v');
    const cropEditor = createCropEditor(crop => {
        setZoom(null);
        update({...state, crop}, {look: activeLook});
    }, notify);
    $('cropBtn').onclick = () => {
        const full = {...state, crop: null};
        const url = Object.keys(DEFAULTS).every(key => full[key] === DEFAULTS[key]) ? photo.url : previewUrl(full);
        cropEditor.open(url, state.crop);
    };

    // A CSS approximation provides immediate drag feedback while the server
    // renders the accurate result. Only the most recent result may replace it.
    let rendered = DEFAULTS;
    let previewTimer;
    let requestId = 0;
    function previewUrl(settings) {
        const query = new URLSearchParams({source: source(), config: btoa(JSON.stringify(settings))});
        return '/preview?' + query;
    }
    function renderPreview() {
        const id = ++requestId;
        clearTimeout(previewTimer);
        $('loading').hidden = true;
        if (!comparison.hidden) refreshOriginal();
        if (Object.keys(DEFAULTS).every(key => state[key] === DEFAULTS[key])) {
            rendered = DEFAULTS;
            preview.style.filter = '';
            preview.src = photo.url;
            return;
        }
        const brightness = 2 ** ((state.exposure-rendered.exposure)/200) * state.brightness / (rendered.brightness || 200);
        const contrast = state.contrast / (rendered.contrast || 200);
        const saturation = state.saturation / (rendered.saturation || 200);
        preview.style.filter = `brightness(${brightness}) contrast(${contrast}) saturate(${saturation})`;
        previewTimer = setTimeout(async () => {
            const requested = state;
            const image = new Image();
            const loadingTimer = setTimeout(() => {
                if (id === requestId) $('loading').hidden = false;
            }, 300);
            try {
                image.src = previewUrl(requested);
                await image.decode();
                if (id !== requestId) return;
                rendered = requested;
                preview.src = image.src;
            } catch {
                if (id === requestId) notify('Preview unavailable. Try importing the photo again.');
            } finally {
                clearTimeout(loadingTimer);
                if (id === requestId) {
                    preview.style.filter = '';
                    $('loading').hidden = true;
                }
            }
        }, 160);
    }

    function refreshOriginal() {
        const {rotation, crop, flip_h, flip_v} = state;
        const url = rotation || crop || flip_h || flip_v
            ? previewUrl({rotation, crop, flip_h, flip_v}) : photo.url;
        if ($('originalPreview').getAttribute('src') !== url) $('originalPreview').src = url;
    }
    function setCompare(active) {
        comparison.hidden = !active;
        $('compareBtn').setAttribute('aria-pressed', active);
        if (active) refreshOriginal();
    }
    $('compareBtn').onclick = () => setCompare(comparison.hidden);
    function updateSplit() {
        const split = +$('compareSlider').value;
        comparison.style.setProperty('--split', split + '%');
        comparison.querySelector('.before').hidden = comparison.clientWidth * split / 100 < 80;
        comparison.querySelector('.after').hidden = comparison.clientWidth * (100 - split) / 100 < 70;
    }
    $('compareSlider').oninput = updateSplit;
    new ResizeObserver(updateSplit).observe(comparison);
    $('compareSlider').oninput();

    let zoom = null;
    function resizePicture(center = false) {
        const width = preview.naturalWidth || photo.width;
        const height = preview.naturalHeight || photo.height;
        const ratio = zoom ?? Math.min(viewport.clientWidth / width, viewport.clientHeight / height);
        $('picture').style.width = Math.round(width * ratio) + 'px';
        $('picture').style.height = Math.round(height * ratio) + 'px';
        $('zoom').textContent = Math.round(ratio * 100) + '%';
        $('zoomOut').disabled = ratio <= 0.05;
        $('zoomIn').disabled = ratio >= 8;
        viewport.classList.toggle('zoomed', viewport.scrollWidth > viewport.clientWidth || viewport.scrollHeight > viewport.clientHeight);
        if (center) {
            viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
            viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
        }
        return ratio;
    }
    function setZoom(value) {
        zoom = value;
        resizePicture(true);
    }
    $('zoomIn').onclick = () => setZoom(Math.min(8, resizePicture() * 1.25));
    $('zoomOut').onclick = () => setZoom(Math.max(.05, resizePicture() / 1.25));
    $('fit').onclick = () => setZoom(null);
    $('zoom').onclick = () => setZoom(zoom === null ? 1 : null);
    new ResizeObserver(() => resizePicture()).observe(viewport);
    viewport.onpointerdown = event => {
        if (!viewport.classList.contains('zoomed') || !comparison.hidden) return;
        viewport.setPointerCapture(event.pointerId);
        const startX = viewport.scrollLeft + event.clientX;
        const startY = viewport.scrollTop + event.clientY;
        viewport.onpointermove = move => {
            viewport.scrollLeft = startX - move.clientX;
            viewport.scrollTop = startY - move.clientY;
        };
    };
    viewport.onlostpointercapture = () => viewport.onpointermove = null;

    function drawHistogram() {
        const canvas = $('histogramCanvas');
        const ctx = canvas.getContext('2d');
        const {width, height} = canvas;
        ctx.clearRect(0, 0, width, height);
        const sample = document.createElement('canvas');
        sample.width = 360;
        sample.height = 240;
        const sampleCtx = sample.getContext('2d');
        sampleCtx.drawImage(preview, 0, 0, sample.width, sample.height);
        const pixels = sampleCtx.getImageData(0, 0, sample.width, sample.height).data;
        const colors = ['#ff575b', '#41d994', '#6093ff'];
        const bins = colors.map(() => new Array(256).fill(0));
        for (let i = 0; i < pixels.length; i += 4) {
            for (let c = 0; c < 3; c++) bins[c][pixels[i+c]]++;
        }
        const peak = Math.max(...bins.flat(), 1);
        ctx.globalCompositeOperation = 'screen';
        bins.forEach((values, channel) => {
            ctx.beginPath();
            ctx.moveTo(0, height);
            values.forEach((value, i) => {
                const y = height - (height-8) * Math.sqrt(value / peak);
                ctx.lineTo(i * width / 255, y);
            });
            ctx.lineTo(width, height);
            ctx.fillStyle = colors[channel] + '91';
            ctx.fill();
            ctx.strokeStyle = colors[channel];
            ctx.lineWidth = 1.6;
            ctx.stroke();
        });
    }

    function showMetadata() {
        $('filename').textContent = photo.name;
        $('sample').hidden = !photo.sample;
        const bytes = photo.file_size;
        const size = bytes >= 1048576 ? (bytes/1048576).toFixed(2) + ' MB' : Math.ceil(bytes/1024) + ' KB';
        $('imageMeta').innerHTML = `<span id="imageDimensions"></span> <b></b> ${photo.format} <b></b> ${size}`;
    }
    preview.onload = () => {
        resizePicture();
        drawHistogram();
    };
    let importing = false;
    async function upload(file) {
        if (!file || importing) return;
        if (!/\.(png|jpe?g|webp)$/i.test(file.name)) return notify('Choose a JPG, PNG or WebP image.');
        importing = true;
        $('uploadBtn').disabled = $('exportBtn').disabled = $('cropBtn').disabled = true;
        notify('Importing photo…');
        const form = new FormData();
        form.append('file', file);
        try {
            const response = await fetch('/upload', {method: 'POST', body: form});
            const result = await response.json();
            if (!result.success) return notify(result.error);
            photo = result;
            showMetadata();
            history = [];
            historyIndex = 0;
            setCompare(false);
            setZoom(null);
            update({...DEFAULTS});
            $('useOriginalSizeBtn').click();
            $('toast').hidden = true;
        } catch {
            notify('Could not import this photo. Try again.');
        } finally {
            importing = false;
            $('uploadBtn').disabled = $('exportBtn').disabled = $('cropBtn').disabled = false;
        }
    }
    $('uploadBtn').onclick = () => $('imageInput').click();
    $('imageInput').onchange = event => {
        upload(event.target.files[0]);
        event.target.value = '';
    };
    document.ondragover = event => {
        event.preventDefault();
        $('canvasContainer').classList.add('drag-hover');
    };
    document.ondragleave = event => {
        if (!event.relatedTarget) $('canvasContainer').classList.remove('drag-hover');
    };
    document.ondrop = event => {
        event.preventDefault();
        $('canvasContainer').classList.remove('drag-hover');
        if (document.querySelector('dialog[open]')) return;
        upload(event.dataTransfer.files[0]);
    };

    // Presets and the code editor share the same settings format.
    function readSettings(input) {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Expected a settings object.');
        const next = {...DEFAULTS};
        for (const key of Object.keys(DEFAULTS)) {
            if (!(key in input)) continue;
            const value = input[key];
            if (key === 'crop') {
                if (value !== null && (!['x','y','width','height'].every(k => Number.isInteger(value[k]))
                    || value.width <= 0 || value.height <= 0)) throw Error('Invalid crop dimensions.');
            } else if (typeof value !== typeof DEFAULTS[key] ||
                (typeof value === 'number' && !Number.isFinite(value))) {
                throw Error('Invalid value for ' + key + '.');
            }
            next[key] = value;
        }
        if (next.crop) {
            const bounds = dimensions({...next, crop: null});
            const {x, y, width, height} = next.crop;
            if (x < 0 || y < 0 || x + width > bounds.width || y + height > bounds.height) {
                throw Error('Crop must fit inside this photo.');
            }
            next.crop = {x, y, width, height};
        }
        return next;
    }

    function loadPresets() {
        try {
            const saved = JSON.parse(localStorage.getItem(PRESETS_STORAGE_KEY));
            if (Array.isArray(saved)) return saved;
        } catch { /* Private browsing may disable storage. */ }
        return [...builtinPresets];
    }

    function savePresets(next) {
        try {
            localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(next));
            presets = next;
            renderPresets();
            return true;
        } catch {
            return false;
        }
    }

    function renderPresets() {
        const library = $('presetsLibrary');
        library.replaceChildren();
        $('clearPresetsBtn').disabled = !presets.length;
        if (!presets.length) {
            const empty = document.createElement('p');
            empty.textContent = 'Save your adjustments or import a preset to start your library.';
            library.append(empty);
        }
        presets.forEach((preset, index) => {
            const tile = document.createElement('div');
            tile.className = 'preset';
            const apply = document.createElement('button');
            apply.textContent = preset.name;
            const description = document.createElement('small');
            description.textContent = preset.desc || 'Custom preset';
            apply.append(description);
            const selected = Object.keys(DEFAULTS).every(k =>
                JSON.stringify(state[k]) === JSON.stringify(preset.settings[k] ?? DEFAULTS[k]));
            tile.classList.toggle('selected', selected);
            apply.setAttribute('aria-pressed', selected);
            apply.onclick = () => {
                try {
                    update(readSettings(preset.settings));
                } catch (error) {
                    notify(error.message);
                }
            };
            const remove = document.createElement('button');
            remove.className = 'tool';
            remove.title = 'Delete ' + preset.name;
            remove.setAttribute('aria-label', remove.title);
            remove.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-close"/></svg>';
            remove.onclick = () => {
                if (confirm('Delete “' + preset.name + '”?') &&
                    !savePresets(presets.filter((_, i) => i !== index))) notify('Could not save library changes.');
            };
            tile.append(apply, remove);
            library.append(tile);
        });
    }
    $('clearPresetsBtn').onclick = () => {
        if (confirm('Delete all presets, including built-in presets?') && !savePresets([])) notify('Could not clear presets.');
    };
    $('savePresetBtn').onclick = () => $('presetDialog').showModal();
    $('closeSave').onclick = () => $('presetDialog').close();
    $('saveForm').onsubmit = event => {
        event.preventDefault();
        const name = $('presetNameInput').value.trim();
        const saved = savePresets([{name, settings: {...state}}, ...presets]);
        $('presetDialog').close();
        if (saved) $('presetNameInput').value = '';
        notify(saved ? 'Preset saved.' : 'Could not save this preset. Check browser storage.');
    };
    $('applyImportBtn').onclick = () => {
        try {
            const items = JSON.parse($('presetImportArea').value);
            if (!Array.isArray(items) || !items.length) throw Error('Paste an array of presets.');
            for (const item of items) {
                if (!item?.name || typeof item.name !== 'string') throw Error('Each preset needs a name.');
                readSettings(item.settings);
            }
            if (!savePresets([...presets, ...items])) throw Error('Could not save these presets.');
            $('presetImportArea').value = '';
            notify('Imported ' + items.length + ' preset(s).');
        } catch (error) {
            notify(error.message);
        }
    };
    async function copy(text) {
        try {
            await navigator.clipboard.writeText(text);
            notify('Copied to clipboard.');
        } catch {
            notify('Clipboard unavailable. Select and copy the text manually.');
        }
    }
    $('copyTemplateBtn').onclick = () => copy(JSON.stringify(builtinPresets, null, 2));
    $('copyJsonBtn').onclick = () => copy(editor.getValue());
    editor.on('change', (_, change) => {
        if (change.origin === 'setValue') return;
        try {
            update(readSettings(JSON.parse(editor.getValue())), {fromCode: true});
        } catch (error) {
            $('jsonStatus').textContent = error instanceof SyntaxError ? 'Invalid JSON. Keeping the last valid settings.' : error.message;
            $('jsonStatus').classList.add('error');
        }
    });
    for (const tab of document.querySelectorAll('[data-tab]')) {
        tab.onclick = () => {
            for (const button of document.querySelectorAll('[data-tab]')) {
                button.setAttribute('aria-pressed', button === tab);
                $(button.getAttribute('aria-controls')).hidden = button !== tab;
            }
            if (tab.dataset.tab === 'json') editor.refresh();
            if (tab.dataset.tab === 'presets') renderPresets();
        };
    }

    const width = $('exportWidth');
    const height = $('exportHeight');
    const lock = $('lockAspect');
    function resizeExport(changed, other) {
        if (!lock.checked) return;
        const ratio = Number(other.placeholder) / Number(changed.placeholder);
        other.value = changed.value ? Math.max(1, Math.round(changed.value * ratio)) : '';
    }
    width.oninput = () => resizeExport(width, height);
    height.oninput = () => resizeExport(height, width);
    lock.onchange = () => width.value ? width.oninput() : height.oninput();
    $('useOriginalSizeBtn').onclick = () => width.value = height.value = '';
    $('exportFormat').onchange = () => {
        $('exportQuality').disabled = $('exportFormat').value === 'png';
    };
    $('exportBtn').onclick = () => {
        const size = dimensions(state);
        width.placeholder = size.width;
        height.placeholder = size.height;
        lock.onchange();
        $('exportError').hidden = true;
        $('exportDialog').showModal();
    };
    $('closeExport').onclick = () => $('exportDialog').close();
    $('exportForm').onsubmit = async event => {
        event.preventDefault();
        $('download').disabled = true;
        $('exportError').hidden = true;
        const options = {
            format: $('exportFormat').value,
            quality: +$('exportQuality').value,
            width: +width.value || null,
            height: +height.value || null
        };
        const filename = photo.name.replace(/\.[^.]+$/, '');
        try {
            const response = await fetch('/export', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({source: source(), settings: state, export_options: options})
            });
            if (!response.ok) throw Error('Export failed.');
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement('a');
            link.href = url;
            link.download = filename + '-edited.' + (options.format === 'jpeg' ? 'jpg' : options.format);
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
            $('exportDialog').close();
            notify('Download started.');
        } catch {
            $('exportError').textContent = 'Export failed. Check the dimensions and try again.';
            $('exportError').hidden = false;
        } finally {
            $('download').disabled = false;
        }
    };

    showMetadata();
    if (!restoreDraft()) update(state);
    else if (historyIndex > 0) notify('Edits restored.');
    if (preview.complete && preview.naturalWidth) preview.onload();
})();
