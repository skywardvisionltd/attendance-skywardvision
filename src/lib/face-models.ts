/**
 * What has to be on disk before the portal can recognize a face at all.
 *
 * These are the filenames the server resolves under `public/models/`. Nothing in this repository
 * downloads them: the recognition weights have to be the ones the owner authorized, and a model
 * arriving from an unreviewed URL would put an unknown biometric decision in charge of the
 * attendance record. `docs/face-recognition.md` records where each file comes from and what licence
 * it carries.
 */
export const FACE_MODEL_ASSETS = [
  {
    kind: "detection",
    role: "face detection",
    path: "/models/face_detection.onnx",
    purpose: "Finds the face in a camera frame and rejects frames with more than one person.",
  },
  {
    kind: "embedding",
    role: "face recognition",
    path: "/models/face_embedding.onnx",
    purpose: "Turns one cropped face into the embedding the server compares against the gallery.",
  },
] as const;

/**
 * Stamped onto every registration the server enrolls, so a template can always be traced back to the
 * weights that produced it. The names are the graph zoo's own export names; the dimension is not
 * listed here because it is measured from the model at load time rather than asserted from a label.
 *
 * A template sealed by any other model is not comparable with these, which is what `modelId` is for:
 * `loadMatchableTemplates()` refuses a dimension mismatch, and this says which build the row came
 * from when the dimensions happen to agree.
 */
export const FACE_ENGINE_IDENTITY = {
  modelId: "insightface-yunet-2023mar+sface-2021dec-int8",
  modelVersion: "opencv-zoo-2023mar-2021dec",
} as const;
