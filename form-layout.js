/*
 * Öğretmenin verdiği form.html dosyasından çıkarılmış gerçek yerleşim.
 * A4: 210 x 297 mm. Bütün merkezler form sayfasına göre normalize edilmiştir.
 * Bu dosyadaki koordinatlar form.html içindeki CSS/JavaScript değerleriyle aynıdır.
 */
const PAGE = { widthMm: 210, heightMm: 297 };
const nx = mm => mm / PAGE.widthMm;
const ny = mm => mm / PAGE.heightMm;

const digitColumns = Array.from({ length: 10 }, (_, digit) => nx(60 + digit * 10));
const digitRows = Array.from({ length: 9 }, (_, place) => ny(62 + place * 8));

const colStarts = [25, 82.5, 140];
const answers = Array.from({ length: 25 }, (_, questionIndex) => {
  const column = Math.floor(questionIndex / 10);
  const row = questionIndex % 10;
  const startX = colStarts[column];
  const centerY = 145 + row * 13;
  return Array.from({ length: 5 }, (_, optionIndex) => [
    nx(startX + 6 + optionIndex * 9),
    ny(centerY)
  ]);
});

export const FORM_LAYOUT = {
  calibrated: true,
  page: PAGE,
  circleCorner: 'bottom-right',
  outputWidth: 1200,
  outputHeight: 1697,
  markerCenters: {
    left: nx(17.5),
    right: nx(192.5),
    top: ny(17.5),
    bottom: ny(279.5)
  },
  sampleHalfMm: 1.45,
  meanFillThreshold: 185,
  darkPixelThreshold: 140,
  minimumDarkRatio: 0.29,
  studentDigits: {
    columns: digitColumns,
    rows: digitRows
  },
  answers
};
