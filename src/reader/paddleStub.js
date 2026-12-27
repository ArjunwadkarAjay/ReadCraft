// PaddleOCR's page-side code imports OpenCV and ONNX Runtime even when the work
// is done in its worker, which carries its own copies. vite.config.js points
// both here, which keeps about 35 MB out of the app.
export default {};
