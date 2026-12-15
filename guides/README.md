# Guides

Every `.json` file in this folder shows up in the tracker's **Guides** tab, with a checkbox for each step. Your ticks are saved.

Format:

```json
{
  "id": "crafting-basics",
  "title": "Crafting basics (PoE2 1.0)",
  "source": "where the facts come from",
  "sections": [
    { "heading": "Act 1", "act": 1,
      "steps": [ { "id": "unique-id", "text": "short instruction", "why": "optional reason" } ] }
  ]
}
```

- `id` must be unique per guide, and each step `id` must be unique inside its guide. Ticks are saved by these ids, so don't rename them once you've started ticking.
- `act` is optional. A section that has one shows on the **Now** tab while you're in that act.
- The crafting guide goes here as `02-crafting-basics.json`. Ask Claude, or send `CHATGPT-PROMPT.md` to ChatGPT.
- After adding or editing a file, refresh the page.
