// Keep the draft in full-resolution pixels. Only Apply changes the editor state.
function createCropEditor(onApply, notify) {
    const $ = id => document.getElementById(id);
    const dialog = $('cropDialog');
    const image = $('cropPreview');
    const picture = $('cropPicture');
    const frame = $('cropFrame');
    const aspect = $('cropAspect');
    const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
    let width, height, box, ratio, drag;

    function draw() {
        frame.style.left = box.x / width * 100 + '%';
        frame.style.top = box.y / height * 100 + '%';
        frame.style.width = box.width / width * 100 + '%';
        frame.style.height = box.height / height * 100 + '%';
        $('cropSize').value = box.width + ' × ' + box.height + ' px';
    }

    function fit() {
        const stage = $('cropStage');
        const scale = Math.min((stage.clientWidth - 36) / width, (stage.clientHeight - 36) / height);
        picture.style.width = Math.round(width * scale) + 'px';
        picture.style.height = Math.round(height * scale) + 'px';
    }
    new ResizeObserver(() => {
        if (dialog.open && box) fit();
    }).observe($('cropStage'));

    function open(url, current) {
        box = null;
        drag = null;
        ratio = null;
        aspect.value = '';
        picture.hidden = true;
        $('cropSize').value = 'Loading…';
        $('applyCrop').disabled = $('resetCrop').disabled = aspect.disabled = true;
        image.onload = () => {
            width = image.naturalWidth;
            height = image.naturalHeight;
            box = current ? {...current} : {x: 0, y: 0, width, height};
            picture.hidden = false;
            $('applyCrop').disabled = $('resetCrop').disabled = aspect.disabled = false;
            fit();
            draw();
        };
        image.onerror = () => {
            if (!dialog.open) return;
            dialog.close();
            notify('Could not load the full photo for cropping.');
        };
        dialog.showModal();
        image.src = url;
    }

    aspect.onchange = () => {
        const [a, b] = aspect.value.split(':').map(Number);
        ratio = aspect.value === 'original' ? width / height : a / b || null;
        if (!ratio) return;
        const w = Math.max(1, Math.round(Math.min(width, height * ratio)));
        const h = Math.max(1, Math.round(Math.min(height, width / ratio)));
        box = {x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), width: w, height: h};
        draw();
    };
    $('resetCrop').onclick = () => {
        aspect.value = '';
        ratio = null;
        box = {x: 0, y: 0, width, height};
        draw();
    };

    function move(start, dx, dy) {
        box.x = clamp(start.x + dx, 0, width - start.width);
        box.y = clamp(start.y + dy, 0, height - start.height);
    }

    function resize(start, corner, dx, dy) {
        // Anchor the opposite corner, including when dragging outside the photo.
        const west = corner.endsWith('w'), north = corner.startsWith('n');
        const anchorX = west ? start.x + start.width : start.x;
        const anchorY = north ? start.y + start.height : start.y;
        const maxW = west ? anchorX : width - anchorX;
        const maxH = north ? anchorY : height - anchorY;
        const min = Math.ceil(Math.min(width, height) * .05);
        let w = start.width + (west ? -dx : dx);
        let h = start.height + (north ? -dy : dy);
        if (ratio) {
            // Project the pointer onto the selected aspect ratio's diagonal.
            const projected = (w * ratio + h) / (ratio * ratio + 1);
            h = Math.min(maxH, maxW / ratio, Math.max(min, min / ratio, projected));
            w = h * ratio;
        } else {
            w = clamp(w, Math.min(min, maxW), maxW);
            h = clamp(h, Math.min(min, maxH), maxH);
        }
        box.width = Math.max(1, Math.round(w));
        box.height = Math.max(1, Math.round(h));
        box.x = west ? anchorX - box.width : anchorX;
        box.y = north ? anchorY - box.height : anchorY;
    }

    frame.onpointerdown = event => {
        if (drag || event.button !== 0) return;
        frame.setPointerCapture(event.pointerId);
        drag = {id: event.pointerId, start: {...box}, x: event.clientX, y: event.clientY,
            corner: event.target.dataset.corner};
    };
    frame.onpointermove = event => {
        if (drag?.id !== event.pointerId) return;
        const dx = Math.round((event.clientX - drag.x) * width / picture.clientWidth);
        const dy = Math.round((event.clientY - drag.y) * height / picture.clientHeight);
        if (drag.corner) resize(drag.start, drag.corner, dx, dy);
        else move(drag.start, dx, dy);
        draw();
    };
    frame.onlostpointercapture = () => drag = null;
    frame.onkeydown = event => {
        const step = event.shiftKey ? 10 : 1;
        const delta = {ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0]};
        if (!delta[event.key]) return;
        event.preventDefault();
        if (event.ctrlKey || event.metaKey) resize({...box}, 'se', ...delta[event.key]);
        else move(box, ...delta[event.key]);
        draw();
    };
    $('cancelCrop').onclick = () => dialog.close();
    $('applyCrop').onclick = () => {
        dialog.close();
        onApply(box.width === width && box.height === height ? null : {...box});
    };
    dialog.onkeydown = event => {
        if (event.key === 'Enter' && event.target === frame) $('applyCrop').click();
    };
    return {open};
}
