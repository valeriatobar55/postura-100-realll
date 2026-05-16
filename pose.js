const { Pose } = window;

let pose = null;

function crearPose(onResultsCallback) {
  pose = new Pose({
    locateFile: (file) => {
      return `node_modules/@mediapipe/pose/${file}`;
    }
  });

  pose.setOptions({
    modelComplexity: 1,
    smoothLandmarks: true,
    enableSegmentation: false,
    minDetectionConfidence: 0.5,
    minTrackingConfidence: 0.5
  });

  pose.onResults(onResultsCallback);

  return pose;
}
