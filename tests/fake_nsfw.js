window.nsfwjs = { load: async () => ({ classify: async () => {
  const bad = window.__nsfwNext === 'porn'; window.__nsfwCalls = (window.__nsfwCalls || 0) + 1;
  return bad ? [{ className: 'Porn', probability: 0.91 }, { className: 'Neutral', probability: 0.05 }] : [{ className: 'Neutral', probability: 0.95 }, { className: 'Porn', probability: 0.01 }];
} }) };
