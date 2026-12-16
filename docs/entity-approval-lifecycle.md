# Entity approval

An entity is a draft until a person approves it. Approval is one step, the same idea as a claim. The map is unchanged by this step: it still shows every entity on an approved claim. A later change can hide drafts from the map.

## Statuses

- **Draft** (`draft` or `needs_review`). New entities land here. They can be edited from Entities, approved, or rejected.
- **Approved.** The name, kind, jurisdiction, description, and short ID are locked on the draft screen. Confirmed → Entities is the only edit, and that edit is written to `entity_review_log`.
- **Rejected.** A claim cannot keep a rejected entity. Reject is refused while an approved claim still uses the entity.

A description of 1 to 400 characters is required to approve. A short ID is not. The kind must already be one of the 14 canonical kinds. The jurisdiction cannot be blank, and a ` / `-separated token cannot be `GB` or `Global`.

## Where approval happens

Entities → To review lists drafts, newest first. A row with a problem cannot be ticked. **Approve selected** asks for a confirmation and calls `admin_promote_entities`, one entity at a time, so one bad row does not undo the others.

The draft claim screen shows both entities. If either is still a draft, the screen shows **Also approve the new entities**. Nothing is approved silently. The plan adds one `promote-entity` step per draft entity, before `promote-claim`. If the claim step fails after an entity step succeeded, the entity stays approved.

A rejected entity blocks the claim: “Delete this draft, or fix the name and save it again.” A draft with a problem says to fix it in Entities first. A complete draft without the tick says to tick the box or approve the entity in Entities first.

## Edits after approval

`entities_review_guard` runs `guard_reviewed_row`. An approved entity cannot be updated or deleted, and a row cannot be inserted as approved. Confirmed → Entities calls `admin_edit_confirmed`, which disables only the triggers whose function is `guard_reviewed_row`, writes the change, and turns the guard back on. The log trigger stays on, so the edit is one `edited` row.

`entity_review_log` is append-only. It records who, when, the old and new values, and a note. It has no foreign key, so a merge can delete a draft and the log keeps that id. App roles cannot insert, update, or delete the log. The trigger writes it.

## Reject

`admin_reject_entity` refuses with “Approved claims use this entity.” while any approved claim uses the entity. Otherwise a draft can be rejected.

## Jurisdiction

Use `UK`, not `GB`. Use `International`, not `Global`. A draft edit rewrites those tokens. The migration rewrites the existing rows: one entity (`9ec6399f-8f75-4bbe-9948-f9baac6b714d`) from `GB` to `UK`, and three sources (`a7ebbce9-8627-4d72-b6fb-3bc1f1060336`, `9f08de27-e474-415b-add0-b5fe1b428fea`, `c772075f-a895-4eee-8cb9-0431c8184711`) from `Global` to `International`.

## What still creates drafts

Weekly ingest still creates entities as drafts. This migration does not change that. It approves 47 entities that were already public on approved claims and already complete (a description and a short ID), by an explicit id list, not by a rule. That approval, dated 25 Nov 2026, covers these 47 only.

The 47 ids:

- `4edd692a-4d6c-4b6f-88fb-221cec459f4b`
- `60af1515-de14-4c87-b1dd-50f3682b02eb`
- `928ee1d6-a498-418d-8c6d-8c0cccdff454`
- `93a044a8-fc91-4917-9f5d-eff88a55c2b9`
- `cc6ce12f-792a-4ac7-bd86-29cc80ac2b1e`
- `0ebee7ac-5623-40e8-a0e1-9d4a600e49ce`
- `62f6f82e-5803-4885-b324-0167a1d8cf51`
- `29cbe7c0-3428-4974-b52f-c88386672171`
- `8fad88fb-47ee-47bc-8342-e71348e2ac29`
- `065c63d3-4666-4736-9b5d-ecfd3f614ddf`
- `197e1a52-7867-455f-a714-5d6da380d0cd`
- `141d561b-c62e-4938-b7bf-a67596e84974`
- `c77abce5-c762-4f4a-9d16-a0c5fbeb2bf0`
- `d33459e1-5818-49e7-ba8b-89247877703b`
- `414141ce-90e6-4dbe-972f-1e943a6d488f`
- `0cc737d8-90e4-40bc-ab62-2780a5cd0691`
- `5fb0c473-d3a9-4ee8-9257-7c29e9c60af7`
- `2923c932-780d-45f9-aef4-6acb8af5cbce`
- `944958de-2d88-4923-9eb9-74ada92f235c`
- `22fc1699-5f5e-45b9-8234-a07bbb318228`
- `df7c433d-e543-442b-997e-a9e23e204fe6`
- `c1403e17-a79b-496f-b8a2-b5f6f3caace3`
- `3ba4d66e-83b7-4de5-8bf6-ef9142db0d86`
- `a6ad9c9d-7ab8-411f-aa60-2346325b8d62`
- `9ae2f951-2016-445c-be40-3dcaa8f3aaa6`
- `d75eaa06-bafc-4f45-9555-2fe1e68c1067`
- `d9cb6001-4cd7-47ea-ab55-98f113a82238`
- `94f4b475-d776-42d3-ae5f-95c500e0eaac`
- `8d92daea-ea8a-4e41-8a22-3502bd524b43`
- `7dffb416-b0b6-43e5-a84c-01fe20d9b7cb`
- `ba01759e-9e7a-4cac-8184-97f81cb989c1`
- `54cf7e80-4d52-4719-96d3-bf4dac226332`
- `f7252b81-3154-4bc9-b139-af626a0bc9e1`
- `b4216bac-0931-49bc-ba18-88db78afbc60`
- `89e1ba59-14b3-4b8b-bda6-50ed16aba7db`
- `993c8c85-a3e8-4026-b859-ee948d73fc2a`
- `344a1618-0265-4596-b40f-f61ff6782d5c`
- `fab7526b-ed20-44b5-9c88-59f184a33207`
- `d1ee1ac6-b60a-4ef0-9a68-71a59229fa72`
- `adb4187d-b189-454f-b808-ea7fe70f8442`
- `083f99f6-ad49-4555-89db-683ac685d353`
- `ee478cf8-22c4-4143-b0a5-5d25421bedb2`
- `55ae51cd-81bd-497c-bd2e-c23dcb452199`
- `a29573bd-fc1d-448b-99c9-e9f46e63d9af`
- `76ad8488-eaaa-4a52-88f1-e5e9c27be9c0`
- `8e449258-81eb-400f-8f91-116a4e57e842`
- `cb3fa9bd-0584-4735-a8a7-118f3ff9aa91`

These eight stay drafts. They have no description and no short ID:

- `f9863dee-994a-43d0-bb5d-3477b302a455` Baden-Württembergische Wertpapierbörse GmbH
- `bc086c9f-d9b5-492a-9e83-364e0a853473` European Commission
- `0cbb3587-4918-4b1c-ab30-aafa206db134` IOSCO
- `b67d0920-6f4b-47c7-bb7b-8840f5219c03` European Union
- `9ec6399f-8f75-4bbe-9948-f9baac6b714d` United Kingdom of Great Britain and Northern Ireland
- `8b89223b-b1d6-4d4a-bd67-ea24cf4f4927` DLT-based assets
- `077d285c-ee50-4779-8f8f-3de5432f4346` financial instruments
- `22093539-8df0-4a36-85e6-db00e135de03` Tokenization of Financial Assets

`EC` already belongs to DG FISMA, so European Commission cannot take that short ID.

## Public entity page

`/entity/<id>` is a public page. It reads the same map as the home page: `loadMap()` selects `public.map_claims` and builds the graph. An id that is not a UUID, or that is not a node on that graph, is a 404. The page does not read `entities` or any other table, so it cannot show a draft, a rejected entity, or an entity that has no qualifying claim.

The map panel shows the description, the short ID when there is one, notes, and a link to the entity page. `/?entity=<id>` opens the map with that node selected when the id is a node. Any other value is ignored.

## Themes

Themes live in `theme_groups`, `themes`, and `entity_themes`. A theme has a slug that never changes. Turning a theme off keeps the tags it already has, hides it on the public map, and stops a new tag. An entity has at most 6 themes.

Tags are written by `admin_set_entity_themes`. A merge moves tags onto the survivor. `admin_add_theme` adds a theme to the catalog and does not tag an entity. Every tag added or removed writes `entity_review_log` with action `themes`. Tagging an approved entity does not change the entity row.

The public map reads `public.map_entity_themes`. The filter shows entities that have any picked theme. `/?theme=<slug>` opens that filter.

## Description check

The gap is closed. Two checks on `entities` hold on every path, including `admin_edit_confirmed`, which disables the review guard for one update:

- `entities_description_length`: a description is empty, or 1–400 characters after trimming spaces and line breaks.
- `entities_approved_description`: an approved entity has a description. A draft may have none.

`entities_description_not_blank` stays. The database counts characters. The form counts JavaScript string length. They differ only for characters outside the basic multilingual plane, such as emoji.
