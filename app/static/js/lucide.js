// Local inline Lucide icons keep the interface crisp and available offline.
const icons = {
  'folder-open': '<path d="M2 7.5A2.5 2.5 0 0 1 4.5 5h5l2 2.5H19.5A2.5 2.5 0 0 1 22 10v1.5"/><path d="m2.5 11.5 2 7a2 2 0 0 0 1.9 1.5h12.2a2 2 0 0 0 1.9-1.5l2-7a2 2 0 0 0-1.9-2.5H4.4a2 2 0 0 0-1.9 2.5Z"/>',
  copy: '<rect x="9" y="3" width="12" height="14" rx="2.5"/><path d="M5 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-1"/>',
  download: '<path d="M12 3v12"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  pencil: '<path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L8 18l-4 1 1-4Z"/><path d="m14 6 4 4"/>',
  'trash-2': '<path d="M4 7h16"/><path d="M9.5 7V4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7"/><path d="M6.5 7 7.5 19.5a1.5 1.5 0 0 0 1.5 1.5h6a1.5 1.5 0 0 0 1.5-1.5L17.5 7"/><path d="M10 11v6m4-6v6"/>',
  x: '<path d="M5 5l14 14"/><path d="M19 5 5 19"/>',
  minus: '<path d="M4 12h16"/>',
  plus: '<path d="M12 4v16"/><path d="M4 12h16"/>',
  globe: '<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4.5" ry="9.5"/><path d="M2.5 12h19"/><path d="M4.5 7.5h15"/><path d="M4.5 16.5h15"/>',
  upload: '<path d="M12 16V4"/><path d="m7.5 8.5 4.5-4.5 4.5 4.5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  play: '<path d="M6.5 4.5 19 12 6.5 19.5Z"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1"/><rect x="14" y="4.5" width="4" height="15" rx="1"/>',
  square: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/>',
  mic: '<rect x="9" y="2.5" width="6" height="10.5" rx="3"/><path d="M12 13V4.5"/><path d="M9.5 7.5h5"/><path d="M6 11a6 6 0 0 0 12 0"/><path d="M12 17v4"/><path d="M8.5 21h7"/>',
  'audio-lines': '<path d="M3 10v4"/><path d="M6.8 7v10"/><path d="M10.6 4v16"/><path d="M14.4 8.5v7"/><path d="M18.2 5.5v13"/><path d="M21.5 10.5v3"/>',
  drum: '<ellipse cx="12" cy="8" rx="8.5" ry="3.2"/><path d="M3.5 8v8.5c0 1.77 3.8 3.2 8.5 3.2s8.5-1.43 8.5-3.2V8"/><circle cx="12" cy="14.2" r="2.2"/><path d="m4.5 3.8 5.2 3.2"/><path d="m19.5 3.8-5.2 3.2"/>',
  bass: '<path d="m15.5 8.5 5-5"/><path d="m18.5 2.5 3 3"/><path d="M14.8 9.2a4.4 4.4 0 0 1-1.3 6.1l-3.6 2.4a3.8 3.8 0 0 1-5.3-5.3L7 8.8a4.4 4.4 0 0 1 6.1-1.3Z"/><circle cx="9.6" cy="14.4" r="1.5"/><path d="m11.8 12.2 4.2-4.2"/>',
  guitar: '<path d="m16.2 7.8 4.6-4.6"/><path d="m19 2.5 2.5 2.5"/><path d="M14.8 9.2 12.4 11.6a2.8 2.8 0 0 0-.5 3.2 4.5 4.5 0 1 1-6.7-6.7 2.8 2.8 0 0 0 3.2-.5l2.4-2.4Z"/><circle cx="8" cy="16" r="2.1"/><path d="m7.1 15.1 1.8 1.8"/>',
  piano: '<rect x="2.5" y="4" width="19" height="16" rx="2.2"/><path d="M2.5 13h19"/><path d="M7.2 4v9"/><path d="M12 4v9"/><path d="M16.8 4v9"/><path d="M6.5 13v7"/><path d="M10.2 13v7"/><path d="M13.8 13v7"/><path d="M17.5 13v7"/>',
  sparkles: '<path d="M11.5 3 13.6 9.4 20 11.5l-6.4 2.1L11.5 20l-2.1-6.4L3 11.5l6.4-2.1Z"/><path d="M19.5 3.5l.7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7Z"/><path d="M18.5 16.5l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5Z"/>',
  'volume-2': '<path d="M11 4.5 6.5 8.5H3v7h3.5l4.5 4Z"/><path d="M15.2 8.8a4.5 4.5 0 0 1 0 6.4"/><path d="M18.2 6a8.5 8.5 0 0 1 0 12"/>',
  'volume-x': '<path d="M11 4.5 6.5 8.5H3v7h3.5l4.5 4Z"/><path d="m16 9.5 5 5"/><path d="m21 9.5-5 5"/>',
  'rotate-ccw': '<path d="M3.5 4.5v5.5H9"/><path d="M4.2 10A8.5 8.5 0 1 1 6.2 18"/>',
  'sliders-horizontal': '<path d="M3 6.5h18"/><path d="M3 12h18"/><path d="M3 17.5h18"/><circle cx="8" cy="6.5" r="2"/><circle cx="15.5" cy="12" r="2"/><circle cx="10.5" cy="17.5" r="2"/>',
  'grip-vertical': '<circle cx="9.5" cy="6" r="1.2"/><circle cx="9.5" cy="12" r="1.2"/><circle cx="9.5" cy="18" r="1.2"/><circle cx="14.5" cy="6" r="1.2"/><circle cx="14.5" cy="12" r="1.2"/><circle cx="14.5" cy="18" r="1.2"/>',
  eye: '<path d="M1.8 12s3.8-7 10.2-7 10.2 7 10.2 7-3.8 7-10.2 7S1.8 12 1.8 12Z"/><circle cx="12" cy="12" r="3.2"/>',
  'eye-off': '<path d="M3 3l18 18"/><path d="M10.6 5.2A10.7 10.7 0 0 1 12 5c6.4 0 10.2 7 10.2 7a18.2 18.2 0 0 1-3.1 4.3"/><path d="M6.6 6.6A18.5 18.5 0 0 0 1.8 12s3.8 7 10.2 7a10.4 10.4 0 0 0 5.4-1.5"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  pin: '<path d="M12 15v6.5"/><path d="M8.5 3.5h7"/><path d="m9.5 3.5-1 5.5L5.5 12v1.5h13V12l-3-3-1-5.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v2.3m0 14.4v2.3M4.9 4.9l1.6 1.6m11 11 1.6 1.6M2.5 12h2.3m14.4 0h2.3M4.9 19.1l1.6-1.6m11-11 1.6-1.6"/><circle cx="12" cy="12" r="6.8" stroke-dasharray="3.2 2.2"/>',
  keyboard: '<rect x="2" y="5.5" width="20" height="13" rx="2.5"/><path d="M5.5 9.5h.01M9 9.5h.01M12.5 9.5h.01M16 9.5h.01M18.5 9.5h.01M6.5 12.5h.01M10 12.5h.01M13.5 12.5h.01M17 12.5h.01M7.5 15.5h9"/>',
  save: '<path d="M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7Z"/><path d="M7.5 3v5.5h7V3"/><rect x="7" y="13" width="10" height="5" rx="1"/>',
  export: '<path d="M14 3h7v7"/><path d="M10 14 21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>',
  undo: '<path d="M8 6.5 4 10.5l4 4"/><path d="M4 10.5h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m16 6.5 4 4-4 4"/><path d="M20 10.5H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
};

export function lucideIcon(name, { className = '', size = 24 } = {}) {
  const body = icons[name];
  if (!body) throw new Error(`Unknown Lucide icon: ${name}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" class="lucide${className ? ` ${className}` : ''}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}