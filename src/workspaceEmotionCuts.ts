export const emotionCuts = ([
  ['기쁨', 'happy', 'happy, smile'],
  ['슬픔', 'sad', 'sad, tears'],
  ['분노', 'angry', 'angry, furrowed brow, clenched teeth'],
  ['공포', 'scared', 'scared, wide-eyed, trembling'],
  ['놀람', 'surprised', 'surprised, open mouth'],
  ['혐오', 'disgusted', 'disgust, grimace'],
  ['신뢰', 'trusting', 'looking at viewer, light smile'],
  ['기대', 'expectant', 'excited, sparkling eyes'],
  ['당황', 'embarrassed', 'embarrassed, flustered, blush'],
  ['질투', 'jealous', 'jealous, looking to the side, pout'],
] as const).map(([name, assetId, emotion]) => ({ name, assetId, emotion }));
