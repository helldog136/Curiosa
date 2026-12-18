// Test module for the bridge from admin buttons to assistant tools (T-095): actions offered to assistants (a plain write, a request, a
// destructive request reserved to administrators, a broken one), and a button that is never offered (a login flow). The values are invented.
const notes = (ctx) => ctx.api.store.list("notes", { limit: 500 });

export default {
  adminPanel: async (ctx) => [
    { type: "table", columns: ["Title", "Text"], rows: (await notes(ctx)).map((n) => [String(n.data.title), String(n.data.body ?? "")]) },
    { type: "adminForm", action: "saveNote", submitLabel: "Save the note", fields: [
      { name: "title", label: "Title", required: true, example: "Spring sale" },
      { name: "body", label: "Text", kind: "textarea" },
      { name: "pinned", label: "Pinned", kind: "switch" },
      { name: "season", label: "Season", kind: "period" },
    ] },
  ],
  adminActions: {
    saveNote: {
      right: "notes.edit",
      run: async (ctx, values) => {
        const title = (values.title ?? "").trim();
        if (!title) return { errors: { title: "Write a title, for example Spring sale." } };
        if (title.length > 80) return { errors: { title: "At most 80 characters." } };
        const id = await ctx.api.store.add("notes", { title, body: values.body ?? "", pinned: values.pinned === "on", season: values.season ?? "", by: ctx.can("notes.edit") ? "editor" : "other" });
        return { ok: `Note "${title}" saved (${id}).` };
      },
    },
    archiveNote: {
      right: "notes.edit",
      run: async (ctx, values) => {
        const all = await notes(ctx);
        const hit = all.find((n) => n.data.title === values.title);
        if (!hit) return { error: `No note named "${values.title}".` };
        await ctx.api.store.update(hit.id, { ...hit.data, archived: true });
        return { ok: `Note "${values.title}" archived.` };
      },
    },
    wipeNotes: async (ctx) => {
      for (const n of await notes(ctx)) await ctx.api.store.remove(n.id);
      return { ok: "Every note was deleted." };
    },
    crash: { right: "notes.edit", run: async () => { throw new Error("internal detail /srv/secret/path"); } },
    connectAccount: async () => ({ ok: "never offered" }),
  },
};
