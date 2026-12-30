const PATHS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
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
  bookmark: 'M7 4.5h10v15l-5-4-5 4z',
  library: 'M5 4.5h4v15H5zM9 4.5h4v15H9zM14.5 6l3.4-1 3.6 13.6-3.4 1z',
  review: 'M4.5 7.5h11v12h-11zM8.5 7.5v-3h11v12h-4',
  words: 'M4 6h16M4 12h11M4 18h14',
  stats: 'M5 19.5v-6M12 19.5v-15M19 19.5v-10',
  settings: 'M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9M15 5.5v4M9 14.5v4',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
}

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className={`icon icon-${name}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}
