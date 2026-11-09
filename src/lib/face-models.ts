/**
 * What has to be on disk before the browser can recognize a face at all.
 *
 * These are the exact filenames the client engine looks for under `public/models/`. Nothing in this
 * repository downloads them: the recognition weights have to be the ones the owner authorized, and
 * a model arriving from an unreviewed URL would put an unknown biometric decision in charge of the
 * attendance record. `docs/face-recognition.md` records where each file comes from and what licence
 * it carries.
 */
export const FACE_MODEL_ASSETS = [
  {
    role: "face detection",
    path: "/models/face_detection.onnx",
    purpose: "Finds the face in a camera frame and rejects frames with more than one person.",
  },
  {
    role: "face recognition",
    path: "/models/face_embedding.onnx",
    purpose: "Turns one cropped face into the embedding the server compares against the gallery.",
  },
] as const;
