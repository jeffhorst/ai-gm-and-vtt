# Coins and gear in Table Chat

Open **Gear commands** above the Table Chat input. Pick an example, edit it, and press Enter. Only slash commands in public Table Chat run transactions. Ordinary conversation and private messages stay messages.

Use `me` for your assigned character (the primary character in GM preview), `Party` for the shared treasury and stash, or a character name or ID. A unique first name works. Quote names containing spaces. For duplicate names, use the item ID.

| Example | Result |
| --- | --- |
| `/coin Dexter +2pp` | Add two platinum pieces |
| `/coin me -15sp` | Spend 15 silver pieces, making change as needed |
| `/pay me Party 3gp` | Move funds between purses |
| `/give me "Healing Potion" 2 lb=0.1 gp=50 magic` | Add two items with weight and value per copy |
| `/give me Wand charges=12 magic` | Add a charged item |
| `/buy me Rope 1gp 2 lb=10` | Buy two ropes for 1 gp each |
| `/sell me Rope 5sp 1` | Sell one rope for 5 sp |
| `/transfer me Party Rope` | Move the whole stack to the party stash |
| `/store me Torch Backpack` | Move a stack into an existing container. Omit the container to take it out |
| `/equip me Longsword main_hand` | Equip in a slot. The default is worn |
| `/unequip me Longsword` | Clear the slot |
| `/consume me Wand 2` | Use two charges, or two copies for uncharged gear |
| `/remove me Torch 3` | Remove three copies without payment |

Quantities default to one. Use whole amounts in pp, gp, sp or cp. Enter 15sp for 1.5 gp. New items default to zero weight unless you specify pounds with lb. Matching loose, uncharged items created by chat stack together. Use the Gear panel to manage linked imported bags.

**Trust model.** Players can record agreed rewards and prices directly for their public characters, their controlled public companions and the shared party. This includes adding money and gear. The server checks access, quantities, funds and equipment conflicts. It does not appraise items or enforce vendor stock. Successful changes leave a public receipt and can be undone by the GM.

**AI GM.** Inspect purses, items and IDs with `inspect_party_gear`. Pass the same commands as the `text` argument of `manage_gear`, using explicit owners. Send up to 20 newline-separated commands (2,000 characters total) as one transaction. A failure cancels the entire batch. Reuse the operation ID only for an identical retry. A receipt means the action is complete. Use `grant_loot` for a drop that still needs claiming.
