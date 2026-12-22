import type { TriviaQuestion } from './types.js';

export interface HangmanEntry {
  word: string;
  category: string;
}

export const HANGMAN_WORDS: readonly HangmanEntry[] = [
  { word: 'SYNTHESIZER', category: 'Instruments & Hardware' },
  { word: 'ACOUSTICS', category: 'Audio Engineering' },
  { word: 'RESONANCE', category: 'Sound Physics' },
  { word: 'OVERTURE', category: 'Musical Form' },
  { word: 'NOCTURNE', category: 'Musical Form' },
  { word: 'HARMONICS', category: 'Sound Physics' },
  { word: 'CRESCENDO', category: 'Dynamics' },
  { word: 'CADENCE', category: 'Music Theory' },
  { word: 'POLYPHONY', category: 'Music Theory' },
  { word: 'STACCATO', category: 'Articulation' },
  { word: 'OBSIDIAN', category: 'Visual Palette' },
  { word: 'LAVENDER', category: 'Visual Palette' },
  { word: 'FREQUENCY', category: 'Audio Engineering' },
  { word: 'EQUALIZER', category: 'Audio Engineering' },
  { word: 'AMPLIFIER', category: 'Audio Hardware' },
  { word: 'MICROPHONE', category: 'Audio Hardware' },
  { word: 'TURNTABLE', category: 'Audio Hardware' },
  { word: 'SOUNDWAVE', category: 'Sound Physics' },
  { word: 'DISSONANCE', category: 'Music Theory' },
  { word: 'REVERBERATION', category: 'Acoustics' },
  { word: 'PENTATONIC', category: 'Music Theory' },
  { word: 'MODULATION', category: 'Music Theory' },
  { word: 'INTERLUDE', category: 'Musical Form' }
];

export const TRIVIA_BANK: readonly TriviaQuestion[] = [
  {
    category: 'Music Theory',
    difficulty: 'easy',
    question: 'How many semitones separate a standard octave in twelve-tone equal temperament?',
    choices: ['8 semitones', '10 semitones', '12 semitones', '14 semitones'],
    correctIndex: 2
  },
  {
    category: 'Audio Engineering',
    difficulty: 'easy',
    question: 'What is the standard sample rate of a Red Book Audio CD?',
    choices: ['32.0 kHz', '44.1 kHz', '48.0 kHz', '96.0 kHz'],
    correctIndex: 1
  },
  {
    category: 'Audio Codecs',
    difficulty: 'medium',
    question: 'Which low-latency audio codec does Discord Voice natively use for real-time audio packets?',
    choices: ['MP3', 'FLAC', 'Opus', 'ALAC'],
    correctIndex: 2
  },
  {
    category: 'Music Production',
    difficulty: 'easy',
    question: 'In a synthesizer envelope generator, what does ADSR stand for?',
    choices: [
      'Amplitude, Delay, Sustain, Resonance',
      'Attack, Decay, Sustain, Release',
      'Analog, Digital, Stereo, Reverb',
      'Attack, Distortion, Sub, Ratio'
    ],
    correctIndex: 1
  },
  {
    category: 'Modern Music',
    difficulty: 'easy',
    question: 'Which album by The Weeknd includes the tracks "Alone Again" and "Blinding Lights"?',
    choices: ['Starboy', 'After Hours', 'Dawn FM', 'Beauty Behind the Madness'],
    correctIndex: 1
  },
  {
    category: 'Sound Physics',
    difficulty: 'hard',
    question: 'Doubling acoustic sound pressure corresponds to approximately how many decibels (+dB SPL)?',
    choices: ['+1 dB', '+3 dB', '+6 dB', '+20 dB'],
    correctIndex: 2
  },
  {
    category: 'Recording History',
    difficulty: 'medium',
    question: 'In which decade was the compact cassette introduced by Philips?',
    choices: ['1950s', '1960s', '1970s', '1980s'],
    correctIndex: 1
  },
  {
    category: 'Classical',
    difficulty: 'medium',
    question: 'What Italian tempo marking instructs performers to play "slowly and broadly"?',
    choices: ['Presto', 'Allegro', 'Largo', 'Vivace'],
    correctIndex: 2
  },
  {
    category: 'Instruments',
    difficulty: 'easy',
    question: 'How many keys does a standard modern concert grand piano have?',
    choices: ['76 keys', '84 keys', '88 keys', '92 keys'],
    correctIndex: 2
  },
  {
    category: 'Synthesis',
    difficulty: 'hard',
    question: 'Which classic 1978 polyphonic synthesizer by Sequential Circuits popularized microprocessor patch memory?',
    choices: ['Minimoog', 'Prophet-5', 'Roland Juno-106', 'Yamaha DX7'],
    correctIndex: 1
  },
  {
    category: 'Music Theory',
    difficulty: 'easy',
    question: 'Which scale degrees form a standard major triad?',
    choices: ['1 - 3 - 5', '1 - b3 - 5', '1 - 4 - 5', '1 - 3 - b7'],
    correctIndex: 0
  },
  {
    category: 'Mastering',
    difficulty: 'medium',
    question: 'LUFS is a loudness unit used in audio mastering. What does LUFS stand for?',
    choices: [
      'Linear Unity Frequency Scale',
      'Loudness Units relative to Full Scale',
      'Lowpass Upper Filter Standard',
      'Level Under Frequency Spectrum'
    ],
    correctIndex: 1
  },
  {
    category: 'Electronic Music',
    difficulty: 'easy',
    question: 'Which French duo released the Grammy-winning 2013 album "Random Access Memories"?',
    choices: ['Justice', 'Air', 'Daft Punk', 'M83'],
    correctIndex: 2
  },
  {
    category: 'Sound Design',
    difficulty: 'medium',
    question: 'Which audio filter attenuates low frequencies below a cutoff while letting higher frequencies pass?',
    choices: ['Low-pass filter', 'Notch filter', 'High-pass filter', 'Comb filter'],
    correctIndex: 2
  },
  {
    category: 'Rhythm',
    difficulty: 'easy',
    question: 'What time signature is a traditional waltz written in?',
    choices: ['2/4', '3/4', '4/4', '5/4'],
    correctIndex: 1
  },
  {
    category: 'Audio Engineering',
    difficulty: 'hard',
    question: 'According to the Nyquist-Shannon sampling theorem, what minimum sample rate captures frequencies up to 20 kHz?',
    choices: ['20 kHz', '32 kHz', '40 kHz', '80 kHz'],
    correctIndex: 2
  }
];
