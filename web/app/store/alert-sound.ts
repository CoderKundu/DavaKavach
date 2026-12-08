// Web Audio keeps the alert self-contained and works without downloading a sound file.
export function playStoreAlert(context: AudioContext) {
  if (context.state !== "running") return;
  const start = context.currentTime;
  const notes = [
    { offset: 0, frequency: 659.25 },
    { offset: 0.13, frequency: 880 },
    { offset: 0.34, frequency: 659.25 },
    { offset: 0.47, frequency: 987.77 },
  ];

  for (const { offset, frequency } of notes) {
    const tone = context.createOscillator();
    const volume = context.createGain();
    const time = start + offset;
    tone.type = "triangle";
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.001, time);
    volume.gain.exponentialRampToValueAtTime(0.48, time + 0.025);
    volume.gain.exponentialRampToValueAtTime(0.001, time + 0.17);
    tone.connect(volume).connect(context.destination);
    tone.start(time);
    tone.stop(time + 0.18);
  }
}
