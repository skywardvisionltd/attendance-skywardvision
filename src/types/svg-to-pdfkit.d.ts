/** svg-to-pdfkit ships JavaScript only; these are the pieces this app actually calls. */
declare module "svg-to-pdfkit" {
  type SvgOptions = {
    width?: number;
    height?: number;
    fitSize?: number;
    preserveAspectRatio?: string;
  };

  function SVGtoPDF(
    doc: PDFKit.PDFDocument,
    svg: string,
    x?: number,
    y?: number,
    options?: SvgOptions,
  ): void;

  export default SVGtoPDF;
}
