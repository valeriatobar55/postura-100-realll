(function () {
  const LANDMARKS = {
    nose: 0,
    leftEar: 7,
    rightEar: 8,
    leftShoulder: 11,
    rightShoulder: 12,
    leftHip: 23,
    rightHip: 24
  };

  const POSTURE_FEATURE_NAMES = [
    'visibility_score',
    'shoulder_width_2d',
    'torso_length_2d',
    'ear_y_diff_norm',
    'shoulder_y_diff_norm',
    'nose_shoulder_x_offset_norm',
    'shoulder_hip_x_offset_norm',
    'nose_forward_z_norm',
    'head_forward_z_norm',
    'shoulder_forward_z_norm',
    'slouch_z_norm',
    'neck_flexion_norm',
    'neck_lateral_angle_deg',
    'trunk_lateral_angle_deg',
    'neck_forward_angle_deg',
    'trunk_forward_angle_deg',
    'head_drop_norm',
    'shoulder_elevation_norm'
  ];

  const DEFAULT_THRESHOLDS = {
    minVisibility: 0.5,
    earTiltNorm: 0.1,
    shoulderTiltNorm: 0.09,
    noseOffsetNorm: 0.34,
    trunkOffsetNorm: 0.18,
    noseForwardZNorm: 0.16,
    headForwardZNorm: 0.18,
    shoulderForwardZNorm: 0.14,
    slouchZNorm: 0.24,
    neckFlexionNorm: 0.2,
    neckForwardAngleDeg: 13,
    trunkForwardAngleDeg: 10,
    neckLateralAngleDeg: 10,
    trunkLateralAngleDeg: 8,
    headDropNorm: 0.12,
    shoulderElevationNorm: 0.08
  };

  const DEFAULT_SMOOTHER = {
    windowMs: 1600,
    minSamples: 8,
    badScoreThreshold: 0.62,
    problemThreshold: 0.55
  };

  function isValidPoint(point) {
    return Boolean(point) && Number.isFinite(point.x) && Number.isFinite(point.y);
  }

  function visibility(point) {
    if (!point || !Number.isFinite(point.visibility)) return 1;
    return point.visibility;
  }

  function isReliablePoint(point, minVisibility = 0.35) {
    return isValidPoint(point) && visibility(point) >= minVisibility;
  }

  function avg2(a, b) {
    if (!isValidPoint(a) || !isValidPoint(b)) return null;
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      z: ((Number(a.z) || 0) + (Number(b.z) || 0)) / 2,
      visibility: (visibility(a) + visibility(b)) / 2
    };
  }

  function distance2d(a, b) {
    if (!isValidPoint(a) || !isValidPoint(b)) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function distance3d(a, b) {
    if (!isValidPoint(a) || !isValidPoint(b)) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y, (Number(a.z) || 0) - (Number(b.z) || 0));
  }

  function safeDiv(value, divisor) {
    if (!Number.isFinite(value) || !Number.isFinite(divisor) || Math.abs(divisor) < 1e-6) return 0;
    return value / divisor;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function positiveOnly(value) {
    return Math.max(0, Number(value) || 0);
  }

  function radToDeg(value) {
    return value * 180 / Math.PI;
  }

  function lateralAngleDeg(top, bottom) {
    if (!isValidPoint(top) || !isValidPoint(bottom)) return 0;
    return Math.abs(radToDeg(Math.atan2(top.x - bottom.x, Math.abs(top.y - bottom.y) || 1e-6)));
  }

  function forwardAngleDeg(forwardZNorm, verticalNorm) {
    return radToDeg(Math.atan2(forwardZNorm, Math.abs(verticalNorm) || 1e-6));
  }

  function pickDepthLandmarks(results) {
    const world = results.poseWorldLandmarks;
    if (world && world.length > LANDMARKS.rightHip) {
      return {
        source: world,
        hasWorldLandmarks: true
      };
    }

    return {
      source: results.poseLandmarks,
      hasWorldLandmarks: false
    };
  }

  function extractPostureFeatures(results) {
    const lm = results && results.poseLandmarks;
    if (!lm || lm.length <= LANDMARKS.rightHip) {
      return {
        valid: false,
        reason: 'missing_landmarks',
        featureVector: POSTURE_FEATURE_NAMES.map(() => 0),
        features: {},
        points: {}
      };
    }

    const nose = lm[LANDMARKS.nose];
    const leftEar = lm[LANDMARKS.leftEar];
    const rightEar = lm[LANDMARKS.rightEar];
    const leftShoulder = lm[LANDMARKS.leftShoulder];
    const rightShoulder = lm[LANDMARKS.rightShoulder];
    const leftHip = lm[LANDMARKS.leftHip];
    const rightHip = lm[LANDMARKS.rightHip];

    const shoulderCenter = avg2(leftShoulder, rightShoulder);
    const hipsReliable = isReliablePoint(leftHip, 0.45) && isReliablePoint(rightHip, 0.45);
    const hipCenter = hipsReliable ? avg2(leftHip, rightHip) : null;
    const headCenter = avg2(leftEar, rightEar) || nose;

    if (!isReliablePoint(nose, 0.35) || !isReliablePoint(leftShoulder, 0.35) || !isReliablePoint(rightShoulder, 0.35) || !shoulderCenter || !headCenter) {
      return {
        valid: false,
        reason: 'insufficient_core_points',
        featureVector: POSTURE_FEATURE_NAMES.map(() => 0),
        features: {},
        points: { nose, shoulderCenter, hipCenter, headCenter }
      };
    }

    const shoulderWidth2d = distance2d(leftShoulder, rightShoulder);
    const torsoLength2d = hipCenter ? distance2d(shoulderCenter, hipCenter) : 0;
    const scale2d = Math.max(shoulderWidth2d, torsoLength2d * 0.6, 1e-4);

    const depth = pickDepthLandmarks(results);
    const dz = depth.source;
    const zLeftEar = dz[LANDMARKS.leftEar];
    const zRightEar = dz[LANDMARKS.rightEar];
    const zNose = dz[LANDMARKS.nose];
    const zLeftShoulder = dz[LANDMARKS.leftShoulder];
    const zRightShoulder = dz[LANDMARKS.rightShoulder];
    const zLeftHip = dz[LANDMARKS.leftHip];
    const zRightHip = dz[LANDMARKS.rightHip];

    const zShoulderCenter = avg2(zLeftShoulder, zRightShoulder);
    const zHipCenter = hipsReliable ? avg2(zLeftHip, zRightHip) : null;
    const zHeadCenter = avg2(zLeftEar, zRightEar) || zNose;
    const depthScale = Math.max(
      distance3d(zLeftShoulder, zRightShoulder),
      zHipCenter ? distance3d(zShoulderCenter, zHipCenter) * 0.6 : 0,
      1e-4
    );
    const cameraDepthScale = Math.max(distance3d(leftShoulder, rightShoulder), 1e-4);

    // MediaPipe usa z menor para puntos mas cerca de la camara.
    const noseForwardZ = shoulderCenter && nose ? shoulderCenter.z - nose.z : 0;
    const headForwardZ = zShoulderCenter && zHeadCenter ? zShoulderCenter.z - zHeadCenter.z : 0;
    const shoulderForwardZ = zHipCenter && zShoulderCenter ? zHipCenter.z - zShoulderCenter.z : 0;
    const slouchZ = zHipCenter && zHeadCenter ? zHipCenter.z - zHeadCenter.z : 0;
    const neckFlexion = safeDiv(nose.y - headCenter.y, scale2d);

    const verticalNeckNorm = safeDiv(Math.abs(headCenter.y - shoulderCenter.y), scale2d);
    const verticalTrunkNorm = hipCenter ? safeDiv(Math.abs(shoulderCenter.y - hipCenter.y), scale2d) : 0;

    const visPoints = [nose, leftEar, rightEar, leftShoulder, rightShoulder].filter(Boolean);
    const visibilityScore = visPoints.reduce((sum, point) => sum + visibility(point), 0) / visPoints.length;

    const features = {
      visibility_score: visibilityScore,
      shoulder_width_2d: shoulderWidth2d,
      torso_length_2d: torsoLength2d,
      ear_y_diff_norm: safeDiv(Math.abs((leftEar && leftEar.y || 0) - (rightEar && rightEar.y || 0)), scale2d),
      shoulder_y_diff_norm: safeDiv(Math.abs(leftShoulder.y - rightShoulder.y), scale2d),
      nose_shoulder_x_offset_norm: safeDiv(Math.abs(nose.x - shoulderCenter.x), scale2d),
      shoulder_hip_x_offset_norm: hipCenter ? safeDiv(Math.abs(shoulderCenter.x - hipCenter.x), scale2d) : 0,
      nose_forward_z_norm: safeDiv(noseForwardZ, cameraDepthScale),
      head_forward_z_norm: safeDiv(headForwardZ, depthScale),
      shoulder_forward_z_norm: safeDiv(shoulderForwardZ, depthScale),
      slouch_z_norm: safeDiv(slouchZ, depthScale),
      neck_flexion_norm: neckFlexion,
      neck_lateral_angle_deg: lateralAngleDeg(headCenter, shoulderCenter),
      trunk_lateral_angle_deg: hipCenter ? lateralAngleDeg(shoulderCenter, hipCenter) : 0,
      neck_forward_angle_deg: forwardAngleDeg(safeDiv(headForwardZ, depthScale), verticalNeckNorm),
      trunk_forward_angle_deg: hipCenter ? forwardAngleDeg(safeDiv(shoulderForwardZ, depthScale), verticalTrunkNorm) : 0,
      head_drop_norm: safeDiv(nose.y - shoulderCenter.y, scale2d),
      shoulder_elevation_norm: hipCenter ? safeDiv(hipCenter.y - shoulderCenter.y, scale2d) : 0
    };

    return {
      valid: visibilityScore >= DEFAULT_THRESHOLDS.minVisibility,
      reason: visibilityScore >= DEFAULT_THRESHOLDS.minVisibility ? 'ok' : 'low_visibility',
      hasWorldLandmarks: depth.hasWorldLandmarks,
      features,
      featureVector: POSTURE_FEATURE_NAMES.map((name) => features[name] || 0),
      points: {
        nose,
        headCenter,
        shoulderCenter,
        hipCenter,
        leftShoulder,
        rightShoulder
      }
    };
  }

  function classifyPostureFrame(featureResult, thresholds = DEFAULT_THRESHOLDS) {
    if (!featureResult || !featureResult.valid) {
      return {
        valid: false,
        posture: 'unknown',
        badScore: 0,
        confidence: 0,
        problems: {
          forwardHead: false,
          roundedBack: false,
          shoulderMisalignment: false,
          trunkLean: false
        },
        scores: {}
      };
    }

    const f = featureResult.features;
    const noseForwardScore = safeDiv(positiveOnly(f.nose_forward_z_norm), thresholds.noseForwardZNorm);
    const headForwardScore = safeDiv(positiveOnly(f.head_forward_z_norm), thresholds.headForwardZNorm);
    const neckForwardScore = safeDiv(positiveOnly(f.neck_forward_angle_deg), thresholds.neckForwardAngleDeg);
    const neckFlexionScore = safeDiv(positiveOnly(f.neck_flexion_norm), thresholds.neckFlexionNorm);

    const scores = {
      forwardHead: Math.max(
        noseForwardScore,
        headForwardScore,
        neckForwardScore,
        safeDiv(f.nose_shoulder_x_offset_norm, thresholds.noseOffsetNorm) * 0.25
      ),
      roundedBack: Math.max(
        safeDiv(positiveOnly(f.shoulder_forward_z_norm), thresholds.shoulderForwardZNorm),
        safeDiv(positiveOnly(f.slouch_z_norm), thresholds.slouchZNorm),
        safeDiv(positiveOnly(f.trunk_forward_angle_deg), thresholds.trunkForwardAngleDeg),
        neckFlexionScore,
        safeDiv(positiveOnly(f.head_drop_norm), thresholds.headDropNorm) * 0.5,
        Math.min(noseForwardScore, neckFlexionScore) * 0.9
      ),
      shoulderMisalignment: Math.max(
        safeDiv(f.shoulder_y_diff_norm, thresholds.shoulderTiltNorm),
        safeDiv(f.ear_y_diff_norm, thresholds.earTiltNorm) * 0.65
      ),
      trunkLean: Math.max(
        safeDiv(f.shoulder_hip_x_offset_norm, thresholds.trunkOffsetNorm),
        safeDiv(f.trunk_lateral_angle_deg, thresholds.trunkLateralAngleDeg),
        safeDiv(f.neck_lateral_angle_deg, thresholds.neckLateralAngleDeg) * 0.35
      )
    };

    const cappedScores = {
      forwardHead: clamp(scores.forwardHead, 0, 1.5),
      roundedBack: clamp(scores.roundedBack, 0, 1.5),
      shoulderMisalignment: clamp(scores.shoulderMisalignment, 0, 1.5),
      trunkLean: clamp(scores.trunkLean, 0, 1.5)
    };

    const problems = {
      forwardHead: cappedScores.forwardHead >= 1,
      roundedBack: cappedScores.roundedBack >= 1,
      shoulderMisalignment: cappedScores.shoulderMisalignment >= 1,
      trunkLean: cappedScores.trunkLean >= 1
    };

    const weightedScore =
      cappedScores.forwardHead * 0.32 +
      cappedScores.roundedBack * 0.32 +
      cappedScores.shoulderMisalignment * 0.2 +
      cappedScores.trunkLean * 0.16;

    const badScore = clamp(weightedScore / 1.2, 0, 1);
    const confidence = clamp((featureResult.features.visibility_score - 0.45) / 0.5, 0, 1);
    const severeProblems = Object.values(problems).filter(Boolean).length;

    return {
      valid: true,
      posture: badScore >= DEFAULT_SMOOTHER.badScoreThreshold || severeProblems >= 2 ? 'bad' : 'good',
      badScore,
      confidence,
      problems,
      scores,
      cappedScores
    };
  }

  function createTemporalSmoother(options = {}) {
    const config = Object.assign({}, DEFAULT_SMOOTHER, options);
    const samples = [];

    function average(values) {
      if (!values.length) return 0;
      return values.reduce((sum, value) => sum + value, 0) / values.length;
    }

    function update(classification, timestamp = Date.now()) {
      if (classification && classification.valid) {
        samples.push({ timestamp, classification });
      }

      const minTime = timestamp - config.windowMs;
      while (samples.length && samples[0].timestamp < minTime) {
        samples.shift();
      }

      const usable = samples.map((sample) => sample.classification);
      const avgBadScore = average(usable.map((item) => item.badScore));
      const problemRatios = {
        forwardHead: average(usable.map((item) => item.problems.forwardHead ? 1 : 0)),
        roundedBack: average(usable.map((item) => item.problems.roundedBack ? 1 : 0)),
        shoulderMisalignment: average(usable.map((item) => item.problems.shoulderMisalignment ? 1 : 0)),
        trunkLean: average(usable.map((item) => item.problems.trunkLean ? 1 : 0))
      };

      const problems = {
        forwardHead: problemRatios.forwardHead >= config.problemThreshold,
        roundedBack: problemRatios.roundedBack >= config.problemThreshold,
        shoulderMisalignment: problemRatios.shoulderMisalignment >= config.problemThreshold,
        trunkLean: problemRatios.trunkLean >= config.problemThreshold
      };

      return {
        ready: usable.length >= config.minSamples,
        sampleCount: usable.length,
        avgBadScore,
        posture: usable.length >= config.minSamples && avgBadScore >= config.badScoreThreshold ? 'bad' : 'good',
        badPosture: usable.length >= config.minSamples && avgBadScore >= config.badScoreThreshold,
        problems,
        problemRatios
      };
    }

    function reset() {
      samples.length = 0;
    }

    return { update, reset };
  }

  function createDatasetRecorder(options = {}) {
    const samples = [];
    const sessionId = options.sessionId || `session_${Date.now()}`;

    function addSample(featureResult, classification, label = null, metadata = {}) {
      if (!featureResult || !featureResult.valid) return null;

      const sample = {
        session_id: sessionId,
        timestamp: Date.now(),
        label_posture: label && label.posture || null,
        label_forward_head: label && Boolean(label.forwardHead),
        label_rounded_back: label && Boolean(label.roundedBack),
        label_shoulder_misalignment: label && Boolean(label.shoulderMisalignment),
        label_trunk_lean: label && Boolean(label.trunkLean),
        model_posture: classification ? classification.posture : null,
        model_bad_score: classification ? classification.badScore : null,
        has_world_landmarks: Boolean(featureResult.hasWorldLandmarks),
        metadata,
        features: Object.assign({}, featureResult.features)
      };

      samples.push(sample);
      return sample;
    }

    function toRows() {
      return samples.map((sample) => {
        const row = {
          session_id: sample.session_id,
          timestamp: sample.timestamp,
          label_posture: sample.label_posture,
          label_forward_head: sample.label_forward_head ? 1 : 0,
          label_rounded_back: sample.label_rounded_back ? 1 : 0,
          label_shoulder_misalignment: sample.label_shoulder_misalignment ? 1 : 0,
          label_trunk_lean: sample.label_trunk_lean ? 1 : 0,
          model_posture: sample.model_posture,
          model_bad_score: sample.model_bad_score,
          has_world_landmarks: sample.has_world_landmarks ? 1 : 0
        };

        POSTURE_FEATURE_NAMES.forEach((name) => {
          row[name] = sample.features[name] || 0;
        });

        return row;
      });
    }

    function toCsv() {
      const rows = toRows();
      const columns = [
        'session_id',
        'timestamp',
        'label_posture',
        'label_forward_head',
        'label_rounded_back',
        'label_shoulder_misalignment',
        'label_trunk_lean',
        'model_posture',
        'model_bad_score',
        'has_world_landmarks'
      ].concat(POSTURE_FEATURE_NAMES);

      const escapeCsv = (value) => {
        if (value === null || value === undefined) return '';
        const text = String(value);
        if (!/[",\n]/.test(text)) return text;
        return `"${text.replace(/"/g, '""')}"`;
      };

      return [
        columns.join(','),
        ...rows.map((row) => columns.map((column) => escapeCsv(row[column])).join(','))
      ].join('\n');
    }

    function clear() {
      samples.length = 0;
    }

    return { addSample, toRows, toCsv, clear, samples };
  }

  window.PostureEngine = {
    LANDMARKS,
    POSTURE_FEATURE_NAMES,
    DEFAULT_THRESHOLDS,
    DEFAULT_SMOOTHER,
    extractPostureFeatures,
    classifyPostureFrame,
    createTemporalSmoother,
    createDatasetRecorder
  };
})();
