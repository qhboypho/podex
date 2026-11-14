(() => {
  'use strict';
  const images=new Map();
  function loadImage(src) {
    if(!images.has(src)) images.set(src,new Promise((resolve,reject)=>{
      const image=new Image();image.onload=()=>resolve(image);
      image.onerror=()=>{images.delete(src);reject(new Error('Không đọc được logo.'));};image.src=src;
    }));
    return images.get(src);
  }
  async function ensureFont(font,text) { if(document.fonts?.load) await document.fonts.load(font,text); }
  function drawLogo(ctx,image,size,y) {
    const ratio=image.naturalWidth/image.naturalHeight;
    const w=ratio>=1?size:size*ratio,h=ratio>=1?size/ratio:size;
    ctx.drawImage(image,-w/2,y-h/2,w,h);
  }
  function drawText(ctx,text,x,y,size) {
    const lines=String(text).split(/\r?\n/);
    lines.forEach((line,index)=>ctx.fillText(line,x,y+(index-(lines.length-1)/2)*size*1.25));
  }
  async function drawWatermark(ctx, W, H, logo) {
    const logoImgEl = logo.src ? await loadImage(logo.src) : null;
    // k: hệ số scale từ reference width → canvas thực. Đảm bảo watermark
    // xuất hiện cùng tỷ lệ trên mọi canvas (preview nhỏ lẫn export 4096px).
    const k = W / 400;
    const ts = Math.max(1, (logo.textSize || 32) * k);
    const ls = Math.max(1, (logo.logoSizePx || 80) * k);
    const fontStr = `${logo.textStyle || 'normal'} ${ts}px "${logo.textFont || 'Arial'}", sans-serif`;
    const wmType = logo.wmType || 'logo';

    // Nạp sẵn font trước khi vẽ bất kỳ text watermark nào (single lẫn grid).
    if (wmType === 'text' || wmType === 'both' || (wmType === 'logo' && !logoImgEl)) {
      const sample = (logo.textContent || '© FORM') + (logo.name || 'FORM');
      await ensureFont(fontStr, sample);
    }

    // ── GRID LINES (drawn before watermarks, on the base alpha) ──
    if (logo.mode === 'grid' && logo.showGridLines) {
      ctx.save();
      ctx.globalAlpha = logo.gridLineOpacity != null ? logo.gridLineOpacity : 0.2;
      ctx.strokeStyle = logo.gridLineColor || '#ffffff';
      ctx.lineWidth = (logo.gridLineWidth || 1) * k;
      if (logo.gridLineStyle === 'dashed') ctx.setLineDash([8 * k, 8 * k]);
      else if (logo.gridLineStyle === 'dotted') ctx.setLineDash([2 * k, 6 * k]);
      else ctx.setLineDash([]);
      const cols = logo.gridCols || 4, rows = logo.gridRows || 4;
      const cellW = W / cols, cellH = H / rows;
      for (let c = 1; c < cols; c++) { ctx.beginPath(); ctx.moveTo(c * cellW, 0); ctx.lineTo(c * cellW, H); ctx.stroke(); }
      for (let r = 1; r < rows; r++) { ctx.beginPath(); ctx.moveTo(0, r * cellH); ctx.lineTo(W, r * cellH); ctx.stroke(); }
      ctx.restore();
    }

    // ── WATERMARK ──
    ctx.save();
    ctx.globalAlpha = logo.opacity;
    ctx.globalCompositeOperation = logo.blendMode || 'source-over';

    // Draw one watermark item centered at (cx, cy). Rotation applied by caller when needed.
    const drawSingle = (cx, cy) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((logo.rotation || 0) * Math.PI / 180);

      const showText = wmType === 'text' || wmType === 'both';
      const showLogo = (wmType === 'logo' || wmType === 'both') && logoImgEl;

      if (showText) {
        ctx.font = fontStr;
        ctx.fillStyle = logo.textColor || '#ffffff';
        if ((logo.shadowBlur || 0) > 0) {
          ctx.shadowBlur = logo.shadowBlur * k;
          ctx.shadowColor = logo.shadowColor || '#000000';
        }
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        drawText(ctx,logo.textContent || '© FORM', 0, (wmType === 'both' && logoImgEl) ? ts * 0.7 : 0,ts);
        ctx.shadowBlur = 0;
      } else if (wmType === 'logo' && !logoImgEl) {
        // fallback text when 'logo' selected but none uploaded
        ctx.font = fontStr;
        ctx.fillStyle = logo.textColor || '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(logo.name || 'FORM', 0, 0);
      }

      if (showLogo) {
        const offsetY = (wmType === 'both') ? -ls * 0.55 : 0;
        drawLogo(ctx, logoImgEl, ls, offsetY);
      }

      ctx.restore();
    };

    if (logo.mode === 'grid') {
      const cols = logo.gridCols || 4, rows = logo.gridRows || 4;
      const cellW = W / cols, cellH = H / rows;
      const extraSpH = (logo.spacingH || 0) * k;
      const extraSpV = (logo.spacingV || 0) * k;
      const sCellW = cellW + extraSpH;
      const sCellH = cellH + extraSpV;
      const pattern = logo.gridType || 'diagonal';

      if (pattern === 'diagonal') {
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            drawSingle((c + 0.5) * sCellW - extraSpH * cols / 2, (r + 0.5) * sCellH - extraSpV * rows / 2);
          }
        }
      } else if (pattern === 'straight') {
        ctx.save();
        ctx.translate(W / 2, H / 2);
        for (let r = -rows; r <= rows; r++) {
          for (let c = -cols; c <= cols; c++) {
            drawSingle(c * sCellW, r * sCellH);
          }
        }
        ctx.restore();
      } else if (pattern === 'brick') {
        for (let r = 0; r < rows * 2; r++) {
          const offset = (r % 2 === 1) ? sCellW * 0.5 : 0;
          for (let c = 0; c < cols; c++) {
            const cx = c * sCellW + offset + sCellW * 0.5;
            const cy = r * (sCellH * 0.5) + sCellH * 0.25;
            if (cx < W + sCellW && cy < H + sCellH && cx > -sCellW && cy > -sCellH) drawSingle(cx, cy);
          }
        }
      } else if (pattern === 'radial') {
        const angles = [0, 60, 120, 180, 240, 300];
        const maxR = Math.sqrt(W * W + H * H) / 2;
        const numRings = Math.max(rows, cols);
        const ringStep = maxR / numRings;
        angles.forEach(angleDeg => {
          for (let ring = 0; ring < numRings; ring++) {
            const r = (ring + 0.5) * ringStep;
            const rad = angleDeg * Math.PI / 180;
            drawSingle(W / 2 + r * Math.cos(rad), H / 2 + r * Math.sin(rad));
          }
        });
      } else if (pattern === 'scatter') {
        const lcg = (s) => (s * 1664525 + 1013904223) % 4294967296;
        let s = 42;
        const total = rows * cols;
        for (let i = 0; i < total; i++) {
          s = lcg(s); const nx = s / 4294967296;
          s = lcg(s); const ny = s / 4294967296;
          s = lcg(s); const na = s / 4294967296;
          const cx = nx * W, cy = ny * H;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate((na * 120 - 60) * Math.PI / 180);
          ctx.translate(-cx, -cy);
          drawSingle(cx, cy);
          ctx.restore();
        }
      } else if (pattern === 'cross') {
        for (let r = 0; r < rows * 2; r++) {
          for (let c = 0; c < cols; c++) {
            const cx = (c + 0.5) * sCellW;
            const cy = (r + 0.5) * (sCellH * 0.5);
            if (cx < W + sCellW && cy < H + sCellH) {
              drawSingle(cx, cy);
              ctx.save();
              ctx.translate(cx, cy);
              ctx.rotate(Math.PI / 2);
              ctx.translate(-cx, -cy);
              drawSingle(cx, cy);
              ctx.restore();
            }
          }
        }
      }
    } else {
      // single mode — position by percentage; the single-mode "Tỷ lệ" slider (logo.scale)
      // multiplies the base sizes so that control stays meaningful.
      const mult = logo.scale || 1;
      const singleFont = `${logo.textStyle || 'normal'} ${ts * mult}px "${logo.textFont || 'Arial'}", sans-serif`;
      const cx = W * logo.x / 100, cy = H * logo.y / 100;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((logo.rotation || 0) * Math.PI / 180);
      const showText = wmType === 'text' || wmType === 'both';
      const showLogo = (wmType === 'logo' || wmType === 'both') && logoImgEl;
      const lsm = ls * mult;
      if (showText) {
        ctx.font = singleFont;
        ctx.fillStyle = logo.textColor || '#ffffff';
        if ((logo.shadowBlur || 0) > 0) { ctx.shadowBlur = logo.shadowBlur * k; ctx.shadowColor = logo.shadowColor || '#000000'; }
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        drawText(ctx,logo.textContent || '© FORM', 0, (wmType === 'both' && logoImgEl) ? ts * mult * 0.7 : 0,ts*mult);
        ctx.shadowBlur = 0;
      } else if (wmType === 'logo' && !logoImgEl) {
        ctx.font = singleFont;
        ctx.fillStyle = logo.textColor || '#ffffff';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(logo.name || 'FORM', 0, 0);
      }
      if (showLogo) {
        const offsetY = (wmType === 'both') ? -lsm * 0.55 : 0;
        drawLogo(ctx, logoImgEl, lsm, offsetY);
      }
      ctx.restore();
    }

    ctx.restore();
  }
  globalThis.FormWatermarkEngine={draw:drawWatermark};
})();

