export const VOICE_LANGUAGES = [
  { code: 'mr-IN', label: 'Marathi', nativeLabel: 'मराठी' },
  { code: 'hi-IN', label: 'Hindi', nativeLabel: 'हिंदी' },
  { code: 'en-IN', label: 'English', nativeLabel: 'English' },
];

const LANG_STORAGE_KEY = 'spraybot_voice_lang';
const MUTE_STORAGE_KEY = 'spraybot_voice_muted';

export function getStoredVoiceLang() {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (VOICE_LANGUAGES.some((l) => l.code === saved)) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'mr-IN';
}

export function setStoredVoiceLang(langCode) {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, langCode);
  } catch {
    // ignore storage errors
  }
}

export function getStoredVoiceMuted() {
  try {
    return localStorage.getItem(MUTE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setStoredVoiceMuted(muted) {
  try {
    localStorage.setItem(MUTE_STORAGE_KEY, muted ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

function formatTankName(tankId, voiceLang) {
  const id = (tankId || '').toUpperCase();
  if (voiceLang === 'mr-IN') {
    if (id === 'TANK_B') return 'टँक बी';
    if (id === 'TANK_A') return 'टँक ए';
    return 'टँक';
  }
  if (voiceLang === 'hi-IN') {
    if (id === 'TANK_B') return 'टैंक बी';
    if (id === 'TANK_A') return 'टैंक ए';
    return 'टैंक';
  }
  if (id === 'TANK_B') return 'Tank B';
  if (id === 'TANK_A') return 'Tank A';
  return 'Tank';
}

function formatCropName(result, voiceLang) {
  const rawCrop = result?.crop_label || result?.crop || 'Crop';
  const lower = String(result?.crop || '').toLowerCase();
  if (voiceLang === 'mr-IN') {
    if (lower === 'cotton') return 'कापूस';
    if (lower === 'sorghum') return 'ज्वारी';
  } else if (voiceLang === 'hi-IN') {
    if (lower === 'cotton') return 'कपास';
    if (lower === 'sorghum') return 'ज्वार';
  }
  return rawCrop;
}

export function buildVoiceSummary(
  result,
  voiceLang = 'mr-IN',
  driftLockoutActive = false,
  rainAlert = false,
  hoursUntilRain = null
) {
  if (!result) return '';

  const isNoPlant =
    result.plant_detected === false ||
    result.status === 'REJECTED_NO_PLANT' ||
    result.crop === 'No Plant Detected';
  const isUnsupported =
    Boolean(result.is_unsupported_crop) || result.status === 'UNSUPPORTED_CROP';
  const isLockout = Boolean(result.weather_lockout) || Boolean(driftLockoutActive);
  const isSpraying =
    !isNoPlant && !isUnsupported && !isLockout && !rainAlert && result.spray_decision === 'ON';

  const crop = formatCropName(result, voiceLang);
  const disease = result.disease_label || result.disease || 'Unknown';
  const volumeMl = Number(result.spray_volume_ml ?? result.volume_ml ?? 0);
  const tank = formatTankName(result.tank_id || result.tank, voiceLang);

  if (isNoPlant) {
    if (voiceLang === 'mr-IN') {
      return 'पानाची प्रतिमा आढळली नाही. सुरक्षिततेसाठी नोझल बंद ठेवले आहेत.';
    }
    if (voiceLang === 'hi-IN') {
      return 'पत्ती की छवि नहीं मिली। सुरक्षा के लिए नोजल बंद रखे गए हैं।';
    }
    return 'No plant leaf detected. Nozzles remain OFF for safety.';
  }

  if (isUnsupported) {
    if (voiceLang === 'mr-IN') {
      return 'हा पिकाचा प्रकार समर्थित नाही. नोझल बंद आहेत.';
    }
    if (voiceLang === 'hi-IN') {
      return 'यह फसल समर्थित नहीं है। नोजल बंद हैं।';
    }
    return 'Unsupported crop detected. Nozzles remain OFF.';
  }

  if (rainAlert) {
    const hrs = hoursUntilRain ?? 6;
    if (voiceLang === 'mr-IN') {
      return `सावधान! पुढील ${hrs} तासांत पावसाची शक्यता आहे. औषध वाहून जाऊ नये म्हणून स्प्रे करणे टाळा.`;
    }
    if (voiceLang === 'hi-IN') {
      return `सावधान! अगले ${hrs} घंटों में बारिश की संभावना है। दवाई धुलने से बचाने के लिए स्प्रे टाल दें।`;
    }
    return `Warning: rain expected in about ${hrs} hours. Postpone spraying to prevent chemical wash-off.`;
  }

  if (isLockout) {
    if (voiceLang === 'mr-IN') {
      return 'वाऱ्याचा वेग किंवा उंची जास्त असल्यामुळे सुरक्षा लॉकआउट सक्रिय आहे. फवारणी तात्पुरती पुढे ढकलली आहे.';
    }
    if (voiceLang === 'hi-IN') {
      return 'तेज़ हवा या ऊंचाई के कारण सुरक्षा लॉकआउट सक्रिय है। छिड़काव अस्थायी रूप से टाल दिया गया है।';
    }
    return 'Safety lockout active due to high wind or canopy height. Spraying is postponed.';
  }

  if (isSpraying) {
    if (voiceLang === 'mr-IN') {
      return `${crop} मध्ये ${disease} आढळले आहे. ${tank} मधून ${volumeMl} मिलीलीटर स्प्रे करा.`;
    }
    if (voiceLang === 'hi-IN') {
      return `${crop} में ${disease} पाया गया है। ${tank} से ${volumeMl} मिलीलीटर स्प्रे करें।`;
    }
    return `${disease} detected in ${crop}. Spray ${volumeMl} mL from ${tank}.`;
  }

  // Healthy
  if (voiceLang === 'mr-IN') {
    return `${crop} निरोगी आहे. फवारणीची आवश्यकता नाही, नोझल बंद आहेत.`;
  }
  if (voiceLang === 'hi-IN') {
    return `${crop} स्वस्थ है। छिड़काव की आवश्यकता नहीं है, नोजल बंद हैं।`;
  }
  return `${crop} is healthy. No spray required, nozzles remain OFF.`;
}

export function stopVoiceSpeech() {
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    window.speechSynthesis.cancel();
  }
}

export function speakText(
  text,
  voiceLang = getStoredVoiceLang(),
  { muted = false, onEnd = null, rate = 0.95 } = {}
) {
  if (muted || !text || typeof window === 'undefined' || !window.speechSynthesis) {
    if (typeof onEnd === 'function') onEnd();
    return false;
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  const voices = window.speechSynthesis.getVoices() || [];
  const targetLower = String(voiceLang || 'mr-IN').toLowerCase();
  const prefix = targetLower.slice(0, 2);
  const matchedVoice =
    voices.find((v) => v.lang && v.lang.toLowerCase() === targetLower) ||
    voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(prefix)) ||
    (prefix === 'mr' ? voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('hi')) : null);

  if (matchedVoice) {
    utterance.voice = matchedVoice;
    utterance.lang = matchedVoice.lang;
  } else {
    utterance.lang = voiceLang || 'mr-IN';
  }
  utterance.rate = rate;
  if (typeof onEnd === 'function') {
    utterance.onend = onEnd;
    utterance.onerror = onEnd;
  }
  window.speechSynthesis.speak(utterance);
  return true;
}

export function speakOfflineQueued(voiceLang = getStoredVoiceLang(), muted = getStoredVoiceMuted()) {
  if (muted || typeof window === 'undefined' || !window.speechSynthesis) {
    return false;
  }
  let text = 'Offline mode: scan saved locally and will sync when internet returns.';
  if (voiceLang === 'mr-IN') {
    text = 'ऑफलाइन मोड: स्कॅन स्थानिकरीत्या जतन केला आहे आणि इंटरनेट आल्यावर सिंक होईल.';
  } else if (voiceLang === 'hi-IN') {
    text = 'ऑफलाइन मोड: स्कैन स्थानीय रूप से सहेजा गया है और इंटरनेट आने पर सिंक होगा।';
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  const voices = window.speechSynthesis.getVoices() || [];
  const prefix = voiceLang.slice(0, 2).toLowerCase();
  const matchedVoice =
    voices.find((v) => v.lang && v.lang.toLowerCase() === voiceLang.toLowerCase()) ||
    voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(prefix)) ||
    (prefix === 'mr' ? voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('hi')) : null);
  if (matchedVoice) {
    utterance.voice = matchedVoice;
    utterance.lang = matchedVoice.lang;
  } else {
    utterance.lang = voiceLang;
  }
  utterance.rate = 0.95;
  window.speechSynthesis.speak(utterance);
  return true;
}

export function speakScanSummary(
  result,
  voiceLang = 'mr-IN',
  { force = false, muted = false, driftLockout = false, rainAlert = false, hoursUntilRain = null } = {}
) {
  if (typeof window === 'undefined' || !window.speechSynthesis) {
    return false;
  }
  if (muted && !force) {
    return false;
  }

  const text = buildVoiceSummary(result, voiceLang, driftLockout, rainAlert, hoursUntilRain);
  if (!text) return false;

  // Cancel any ongoing utterance so alerts never overlap
  window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(text);
  const voices = window.speechSynthesis.getVoices() || [];
  const targetLower = voiceLang.toLowerCase();
  const prefix = targetLower.slice(0, 2);

  let matchedVoice =
    voices.find((v) => v.lang && v.lang.toLowerCase() === targetLower) ||
    voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(prefix));

  // If Marathi voice is unavailable on device, fall back to Hindi voice if present
  if (!matchedVoice && prefix === 'mr') {
    matchedVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('hi'));
  }

  if (matchedVoice) {
    utterance.voice = matchedVoice;
    utterance.lang = matchedVoice.lang;
  } else {
    utterance.lang = voiceLang;
  }
  utterance.rate = 0.95;

  window.speechSynthesis.speak(utterance);
  return true;
}
