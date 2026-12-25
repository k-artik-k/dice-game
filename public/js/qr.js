import qrcode from './vendor/qrcode.mjs';

export function renderQrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({
    cellSize: 4,
    margin: 2,
    scalable: true,
  });
}
