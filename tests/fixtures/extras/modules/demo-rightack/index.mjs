// Test module for the owner agreement to declared rights (T-095): the tests rewrite module.json to declare `right` in a later version.
export default {
  mcp: {
    notes_read: async () => ({ notes: ["etoile_nord"] }),
    notes_write: async () => ({ ok: true }),
    notes_wipe: async () => ({ wiped: true }),
  },
};
