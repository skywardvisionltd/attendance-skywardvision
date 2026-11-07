import "server-only";
import QRCode from "qrcode";

// Navy modules on white, generous quiet zone and no logo over the code: the scanning reliability
// of the card matters more than decoration, and the branding lives in the card header instead.
const BASE = {
  errorCorrectionLevel: "M" as const,
  margin: 4,
  color: { dark: "#101727", light: "#FFFFFF" },
};

export async function qrSvg(payload: string, size = 260): Promise<string> {
  return QRCode.toString(payload, { ...BASE, type: "svg", width: size });
}

export async function qrPng(payload: string, size = 1024): Promise<Buffer> {
  return QRCode.toBuffer(payload, { ...BASE, type: "png", width: size });
}
