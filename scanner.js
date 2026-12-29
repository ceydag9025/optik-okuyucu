import { FORM_LAYOUT } from './form-layout.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class OpticalScanner {
  constructor(video, canvas, callbacks = {}) {
    this.video = video;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    this.callbacks = callbacks;
    this.stream = null;
    this.running = false;
    this.torchOn = false;
    this.lastFrameAt = 0;
    this.busy = false;
    this.frameHandle = null;
  }

  async waitForOpenCV(timeoutMs = 30000) {
    const started = Date.now();
    this.callbacks.onStatus?.('Görüntü işleme kütüphanesi hazırlanıyor…', 'search');
    while (Date.now() - started < timeoutMs) {
      const cv = window.cv;
      if (
        cv &&
        typeof cv.Mat === 'function' &&
        typeof cv.connectedComponentsWithStats === 'function' &&
        typeof cv.getPerspectiveTransform === 'function'
      ) {
        return;
      }
      await sleep(250);
    }
    throw new Error('Görüntü işleme kütüphanesi yüklenemedi. İnternet bağlantısını kontrol edip sayfayı yenile.');
  }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Bu tarayıcı kamera erişimini desteklemiyor. Uygulamayı HTTPS adresinden açmalısın.');
    }
    await this.waitForOpenCV();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      }
    });
    this.video.srcObject = this.stream;
    await this.video.play();
    this.running = true;
    this.callbacks.onStarted?.(this.getTorchSupport());
    this.loop();
  }

  stop() {
    this.running = false;
    if (this.frameHandle !== null) cancelAnimationFrame(this.frameHandle);
    this.frameHandle = null;
    this.busy = false;
    if (this.stream) this.stream.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.torchOn = false;
    this.callbacks.onStopped?.();
  }

  getTorchSupport() {
    const track = this.stream?.getVideoTracks?.()[0];
    try { return !!track?.getCapabilities?.().torch; }
    catch { return false; }
  }

  async toggleTorch() {
    const track = this.stream?.getVideoTracks?.()[0];
    if (!track) throw new Error('Önce kamerayı başlat.');
    let capabilities;
    try { capabilities = track.getCapabilities?.(); }
    catch { capabilities = null; }
    if (!capabilities?.torch) throw new Error('Bu cihaz veya tarayıcı fener kontrolünü desteklemiyor.');
    this.torchOn = !this.torchOn;
    await track.applyConstraints({ advanced: [{ torch: this.torchOn }] });
    return this.torchOn;
  }

  loop = () => {
    if (!this.running) return;
    const now = performance.now();
    if (!this.busy && now - this.lastFrameAt > 350 && this.video.readyState >= 2) {
      this.lastFrameAt = now;
      this.busy = true;
      try {
        const result = this.readCurrentFrame();
        if (result?.status === 'ok') this.callbacks.onReading?.(result.data);
        else if (result?.status) this.callbacks.onStatus?.(result.message, result.status);
      } catch (error) {
        this.callbacks.onStatus?.(error.message || 'Görüntü işlenirken bir sorun oluştu.', 'error');
      } finally {
        this.busy = false;
      }
    }
    this.frameHandle = requestAnimationFrame(this.loop);
  };

  readCurrentFrame() {
    const cv = window.cv;
    const width = this.video.videoWidth;
    const height = this.video.videoHeight;
    if (!width || !height) return { status: 'search', message: 'Kamera görüntüsü bekleniyor…' };

    this.canvas.width = width;
    this.canvas.height = height;
    this.ctx.drawImage(this.video, 0, 0, width, height);

    const source = cv.imread(this.canvas);
    const gray = new cv.Mat();
    const blurred = new cv.Mat();
    const binary = new cv.Mat();
    const labels = new cv.Mat();
    const stats = new cv.Mat();
    const centroids = new cv.Mat();

    try {
      cv.cvtColor(source, gray, cv.COLOR_RGBA2GRAY);
      cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);

      // 1) Otsu eşikleme ile bağlı bileşen analizi
      cv.threshold(blurred, binary, 0, 255, cv.THRESH_BINARY_INV + cv.THRESH_OTSU);
      cv.connectedComponentsWithStats(binary, labels, stats, centroids, 8, cv.CV_32S);

      let found = this.findMarkersFromComponents(cv, binary, stats, centroids, width, height);
      let circle = found.find(m => m.kind === 'circle');
      let squares = found.filter(m => m.kind === 'square');

      // 2) Yetersiz ışık/parlama varsa Adaptive Threshold yedeklemesi
      if (!circle || squares.length < 3) {
        const blockSize = Math.max(21, (Math.round(Math.min(width, height) * 0.045) | 1));
        cv.adaptiveThreshold(blurred, binary, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, blockSize, 10);
        cv.connectedComponentsWithStats(binary, labels, stats, centroids, 8, cv.CV_32S);
        found = this.findMarkersFromComponents(cv, binary, stats, centroids, width, height);
        circle = found.find(m => m.kind === 'circle');
        squares = found.filter(m => m.kind === 'square');
      }

      if (!circle || squares.length < 3) {
        return {
          status: 'search',
          message: `İşaretler aranıyor… (Kare: ${squares.length}/3, Daire: ${circle ? 1 : 0}/1)`
        };
      }

      const ordered = this.orderMarkers(circle, squares);
      if (!ordered) {
        return {
          status: 'orientation',
          message: 'Formun üst kenarı kameranın soluna bakacak şekilde formu döndür.'
        };
      }

      const warped = this.warpToForm(cv, source, ordered);
      try {
        const parsed = this.readBubbles(cv, warped);
        if (parsed.invalid) {
          return { status: 'search', message: parsed.invalid };
        }
        return { status: 'ok', data: parsed };
      } finally {
        warped.delete();
      }
    } finally {
      source.delete();
      gray.delete();
      blurred.delete();
      binary.delete();
      labels.delete();
      stats.delete();
      centroids.delete();
    }
  }

  findMarkersFromComponents(cv, binary, stats, centroids, width, height) {
    const minSide = Math.min(width, height) * 0.02;
    const minArea = minSide * minSide * 0.4;
    const maxArea = width * height * 0.055;
    const candidates = [];

    const numLabels = stats.rows;
    for (let i = 1; i < numLabels; i++) {
      const left = stats.intAt(i, cv.CC_STAT_LEFT);
      const top = stats.intAt(i, cv.CC_STAT_TOP);
      const w = stats.intAt(i, cv.CC_STAT_WIDTH);
      const h = stats.intAt(i, cv.CC_STAT_HEIGHT);
      const area = stats.intAt(i, cv.CC_STAT_AREA);

      if (w < minSide || h < minSide) continue;
      if (area < minArea || area > maxArea) continue;
      if (left <= 1 || top <= 1 || left + w >= width - 1 || top + h >= height - 1) continue;

      const aspect = w / Math.max(1, h);
      if (Math.abs(aspect - 1) > 0.35) continue;

      const fillFactor = area / Math.max(1, w * h);
      // İçi boş kalın siyah kare/daire çerçeveleri
      if (fillFactor < 0.14 || fillFactor > 0.85) continue;

      const cx = centroids.doubleAt(i, 0);
      const cy = centroids.doubleAt(i, 1);

      const pad = Math.max(2, Math.round(Math.min(w, h) * 0.15));
      const rx = Math.max(0, left - pad);
      const ry = Math.max(0, top - pad);
      const rw = Math.min(binary.cols - rx, w + pad * 2);
      const rh = Math.min(binary.rows - ry, h + pad * 2);
      const roi = binary.roi(new cv.Rect(rx, ry, rw, rh));
      const contours = new cv.MatVector();
      const hierarchy = new cv.Mat();
      let kind = null;

      try {
        cv.findContours(roi, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
        if (contours.size() > 0) {
          let bestIdx = 0;
          let bestArea = 0;
          for (let c = 0; c < contours.size(); c++) {
            const cntTmp = contours.get(c);
            const ca = cv.contourArea(cntTmp);
            cntTmp.delete();
            if (ca > bestArea) { bestArea = ca; bestIdx = c; }
          }
          const cnt = contours.get(bestIdx);
          const peri = cv.arcLength(cnt, true);
          const approx = new cv.Mat();
          cv.approxPolyDP(cnt, approx, 0.04 * peri, true);
          const circularity = peri > 0 ? (4 * Math.PI * bestArea) / (peri * peri) : 0;

          if (circularity > 0.72 && approx.rows >= 7) {
            kind = 'circle';
          } else if (approx.rows === 4 && cv.isContourConvex(approx)) {
            kind = 'square';
          } else if (circularity > 0.66) {
            kind = 'circle';
          } else {
            kind = 'square';
          }
          approx.delete();
          cnt.delete();
        }
      } finally {
        roi.delete();
        contours.delete();
        hierarchy.delete();
      }

      if (kind) candidates.push({ x: cx, y: cy, area, kind });
    }

    const dedupDist = Math.min(width, height) * 0.04;
    const unique = [];
    for (const marker of candidates.sort((a, b) => b.area - a.area)) {
      if (!unique.some(u => u.kind === marker.kind && Math.hypot(u.x - marker.x, u.y - marker.y) < dedupDist)) {
        unique.push(marker);
      }
    }

    const circle = unique.filter(m => m.kind === 'circle').sort((a, b) => b.area - a.area)[0];
    const squares = unique.filter(m => m.kind === 'square').sort((a, b) => b.area - a.area).slice(0, 3);
    return [...(circle ? [circle] : []), ...squares];
  }

  orderMarkers(circle, squares) {
    if (FORM_LAYOUT.circleCorner !== 'bottom-right' || squares.length < 3) return null;

    // Daire (BR) ile çapraz olan kare TL'dir.
    const topLeft = [...squares].sort((a, b) =>
      Math.hypot(circle.x - b.x, circle.y - b.y) - Math.hypot(circle.x - a.x, circle.y - a.y)
    )[0];

    const remaining = squares.filter(p => p !== topLeft);
    if (remaining.length !== 2) return null;

    // İstenen tutuşta (formun üst kenarı kameranın soluna bakar):
    // TL -> TR yaklaşık yukarı (-y), TL -> BL yaklaşık sağa (+x).
    const trScore = p => -(p.y - topLeft.y) - 0.5 * Math.abs(p.x - topLeft.x);
    const topRight = [...remaining].sort((a, b) => trScore(b) - trScore(a))[0];
    const bottomLeft = remaining.find(p => p !== topRight);

    const dxTop = topRight.x - topLeft.x;
    const dyTop = topRight.y - topLeft.y;
    const dxLeft = bottomLeft.x - topLeft.x;
    const dyLeft = bottomLeft.y - topLeft.y;

    const topEdgeCorrect = dyTop < -6 && Math.abs(dyTop) > Math.abs(dxTop) * 0.4;
    const sideEdgeCorrect = dxLeft > 6 && dxLeft > Math.abs(dyLeft) * 0.4;
    if (!topEdgeCorrect || !sideEdgeCorrect) return null;

    // warpToForm hedef sırası ile birebir aynı: [TL, TR, BL, BR]
    return [topLeft, topRight, bottomLeft, circle];
  }

  warpToForm(cv, source, markers) {
    const { outputWidth: width, outputHeight: height, markerCenters } = FORM_LAYOUT;
    const left = markerCenters.left * width;
    const right = markerCenters.right * width;
    const top = markerCenters.top * height;
    const bottom = markerCenters.bottom * height;

    const sourcePoints = cv.matFromArray(4, 1, cv.CV_32FC2, markers.flatMap(p => [p.x, p.y]));
    const destinationPoints = cv.matFromArray(4, 1, cv.CV_32FC2, [
      left, top,
      right, top,
      left, bottom,
      right, bottom
    ]);

    const transform = cv.getPerspectiveTransform(sourcePoints, destinationPoints);
    const output = new cv.Mat();
    try {
      cv.warpPerspective(
        source,
        output,
        transform,
        new cv.Size(width, height),
        cv.INTER_LINEAR,
        cv.BORDER_CONSTANT,
        new cv.Scalar(255, 255, 255, 255)
      );
      return output;
    } finally {
      sourcePoints.delete();
      destinationPoints.delete();
      transform.delete();
    }
  }

  readBubbles(cv, warped) {
    const gray = new cv.Mat();
    cv.cvtColor(warped, gray, cv.COLOR_RGBA2GRAY);
    const scaleX = FORM_LAYOUT.outputWidth;
    const scaleY = FORM_LAYOUT.outputHeight;
    const half = Math.max(4, Math.round(FORM_LAYOUT.sampleHalfMm * scaleX / FORM_LAYOUT.page.widthMm));

    // ROI bug'ı düzeltildi: region.data yerine satır-sütun (ucharPtr) ile SADECE kutu içi pikseller okunur.
    const measure = (nx, ny) => {
      const px = Math.round(nx * scaleX);
      const py = Math.round(ny * scaleY);
      const size = half * 2;
      const x0 = Math.max(0, Math.min(gray.cols - size, px - half));
      const y0 = Math.max(0, Math.min(gray.rows - size, py - half));
      let sum = 0;
      let dark = 0;
      let total = 0;

      for (let y = y0; y < y0 + size; y++) {
        for (let x = x0; x < x0 + size; x++) {
          const val = gray.ucharPtr(y, x)[0];
          sum += val;
          if (val < FORM_LAYOUT.darkPixelThreshold) dark++;
          total++;
        }
      }
      return {
        mean: total ? sum / total : 255,
        darkRatio: total ? dark / total : 0
      };
    };

    try {
      const digits = [];
      for (let row = 0; row < 9; row++) {
        const rowMetrics = [];
        for (let digit = 0; digit < 10; digit++) {
          const m = measure(FORM_LAYOUT.studentDigits.columns[digit], FORM_LAYOUT.studentDigits.rows[row]);
          rowMetrics.push({ index: digit, ...m });
        }
        const marked = this.selectMarked(rowMetrics, true);
        if (marked.length !== 1) {
          return {
            invalid: marked.length === 0
              ? `${row + 1}. öğrenci numarası hanesi okunamadı.`
              : `${row + 1}. öğrenci numarası hanesinde birden fazla rakam işaretli.`
          };
        }
        digits.push(marked[0]);
      }

      const answers = FORM_LAYOUT.answers.map(question => {
        const qMetrics = question.map(([x, y], optionIndex) => ({
          index: optionIndex,
          ...measure(x, y)
        }));
        return this.selectMarked(qMetrics, false);
      });

      return { studentNumber: digits.join(''), answers };
    } finally {
      gray.delete();
    }
  }

  selectMarked(metrics, isDigitRow) {
    const baseFilled = m =>
      m.mean < FORM_LAYOUT.meanFillThreshold && m.darkRatio >= FORM_LAYOUT.minimumDarkRatio;

    const direct = metrics.filter(baseFilled).map(m => m.index);
    if (direct.length > 0) return direct;

    // Aydınlatma/pozlama farklarında satır içi göreceli koyuluk farkına göre yedek seçim.
    const sorted = [...metrics].sort((a, b) => a.mean - b.mean);
    const darkest = sorted[0];
    const second = sorted[1];
    const medianMean = sorted[Math.floor(sorted.length / 2)].mean;
    const minRatio = isDigitRow ? 0.16 : 0.14;

    if (
      darkest.darkRatio >= minRatio &&
      medianMean - darkest.mean >= 18 &&
      second.mean - darkest.mean >= 10
    ) {
      return [darkest.index];
    }
    return [];
  }
}
