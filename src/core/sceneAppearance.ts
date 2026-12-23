export const SOLAR_DAWN_MINUTE = 5 * 60 + 30;
export const SOLAR_DUSK_MINUTE = 19 * 60;
export const SOLAR_DAYLIGHT_BLEND_LIMIT = 0.56;
export const STUDY_PLUG_POSITION = { x: 10.22, z: 1.88 } as const;

export function resolveTvChannelKey(channel: string): 'sky' | 'ocean' | 'city' {
  if (channel.includes('海洋') || channel.includes('珊瑚')) return 'ocean';
  if (channel.includes('未来') || channel.includes('都市')) return 'city';
  return 'sky';
}

export function resolveSvgDayPhase(simMinutes: number): 'night' | 'twilight' | 'day' {
  if (simMinutes <= SOLAR_DAWN_MINUTE || simMinutes >= SOLAR_DUSK_MINUTE) {
    return 'night';
  }
  const progress = (simMinutes - SOLAR_DAWN_MINUTE) / (SOLAR_DUSK_MINUTE - SOLAR_DAWN_MINUTE);
  return Math.sin(progress * Math.PI) < SOLAR_DAYLIGHT_BLEND_LIMIT ? 'twilight' : 'day';
}
