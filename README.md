# Filling in the Dash

A memorial web app. Every gravestone shows two dates — the day someone was born and the day they died. This app fills in the dash between them.

Visitors scan a QR code at the gravesite (or open the link at home) and read the story of a life: chapters, a timeline, photos, videos, and memories from family and friends.

## How it works
- **Visitors** need no account. Scan the QR code and read.
- **Families** log in to build and manage the page.
- **Two co-owners** per memorial, with equal rights. Big actions (deleting the memorial, removing an owner, transferring ownership) need both to agree.
- **Editors** can be invited to help add photos and stories.
- **Guestbook** memories from visitors stay hidden until the family approves them.

## Project layout
- `database/schema.sql` — the PostgreSQL database
- `database/tests/test_rules.sql` — tests for the two-owner rules