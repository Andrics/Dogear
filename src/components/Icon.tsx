const PATHS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  download: 'M12 4.5v10.5M7.5 10.5L12 15l4.5-4.5M5 19.5h14',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  ignored: 'M12 4.5a7.5 7.5 0 100 15 7.5 7.5 0 000-15M6.7 6.7l10.6 10.6',
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M8.5 5.5v13M15.5 5.5v13',
  sound: 'M4 10v4h3.5L12 18V6l-4.5 4zM15.5 9a4 4 0 010 6M18 6.5a8 8 0 010 11',
  video: 'M4 6h16v12H4zM10 9.5v5l4.5-2.5z',
  full: 'M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15',
  small: 'M9 4.5V9H4.5M19.5 9H15V4.5M15 19.5V15h4.5M4.5 15H9v4.5',
  captions: 'M4 6h16v12H4zM7.5 14.5h4M14.5 14.5h2',
  replay: 'M5 5v5h5M5.5 10a7.5 7.5 0 112 7.5',
  undo: 'M8.5 5L4 9.5 8.5 14M4.5 9.5H14a5.25 5.25 0 010 10.5H9',
  edit: 'M5 19l1-4L16 5l3 3L9 18zM13.5 7.5l3 3',
  mute: 'M4 10v4h3.5L12 18V6l-4.5 4zM16 9.5l5 5M21 9.5l-5 5',
  bookmark: 'M7 4.5h10v15l-5-4-5 4z',
  library: 'M5 4.5h4v15H5zM9 4.5h4v15H9zM14.5 6l3.4-1 3.6 13.6-3.4 1z',
  review: 'M4.5 7.5h11v12h-11zM8.5 7.5v-3h11v12h-4',
  words: 'M4 6h16M4 12h11M4 18h14',
  stats: 'M5 19.5v-6M12 19.5v-15M19 19.5v-10',
  settings: 'M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9M15 5.5v4M9 14.5v4',
  headphones:
    'M4.5 15.5V12a7.5 7.5 0 0115 0v3.5M4.5 14h2a1.5 1.5 0 011.5 1.5v2.5a1.5 1.5 0 01-1.5 1.5H6A1.5 1.5 0 014.5 18zM19.5 14h-2a1.5 1.5 0 00-1.5 1.5v2.5a1.5 1.5 0 001.5 1.5h.5a1.5 1.5 0 001.5-1.5z',
  enlarge: 'M13.5 4.5h6v6M19.5 4.5l-6.5 6.5M10.5 19.5h-6v-6M4.5 19.5l6.5-6.5',
  back5:
    'M8.5 2.5L5 5.5l3.5 3M5.5 5.5H12a7.5 7.5 0 11-7.5 7.5M14 10.2h-3.2l-.3 2.6c2-.8 3.7 0 3.7 1.7s-2 2.4-3.9 1.4',
  forward5:
    'M15.5 2.5l3.5 3-3.5 3M18.5 5.5H12a7.5 7.5 0 107.5 7.5M13.8 10.2h-3.2l-.3 2.6c2-.8 3.7 0 3.7 1.7s-2 2.4-3.9 1.4',
  back2:
    'M8.5 2.5L5 5.5l3.5 3M5.5 5.5H12a7.5 7.5 0 11-7.5 7.5M10.2 11.7a1.85 1.85 0 113.3 1.1l-3.3 3.5h3.8',
  forward2:
    'M15.5 2.5l3.5 3-3.5 3M18.5 5.5H12a7.5 7.5 0 107.5 7.5M10.2 11.7a1.85 1.85 0 113.3 1.1l-3.3 3.5h3.8',
  previousLine: 'M5 19h14M5 15h8M8 9l4-4 4 4',
  nextLine: 'M5 5h14M5 9h8M8 15l4 4 4-4',
  repeat: 'M16 3.5l3 3-3 3M4.5 11.5v-1a4 4 0 014-4H19M8 20.5l-3-3 3-3M19.5 12.5v1a4 4 0 01-4 4H5',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
}

export type IconName = keyof typeof PATHS

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className={`icon icon-${name}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}
