# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

"Burak" — a restaurant backend in Express + TypeScript + MongoDB (Mongoose). One server exposes two frontends:

- **`/admin`** — BSSR (server-rendered EJS) admin panel for the restaurant owner. Routes in [src/router-admin.ts](src/router-admin.ts), views in [src/views/](src/views/), static JS/CSS in [src/public/](src/public/).
- **`/`** — REST API consumed by a separate React SPA. Routes in [src/router.ts](src/router.ts).

Code comments are frequently written in Uzbek.

## Commands

```bash
npm run start:dev   # nodemon + ts-node, auto-reload (main dev command)
npm start           # ts-node src/server.ts
npm run build       # tsc -> dist/
npm run train       # runs src/train.ts, a scratch file for practice snippets (not part of the app)
```

There is no test suite or linter configured. API requests are tested manually via Postman — collections live in [postman/collections/](postman/collections/) (`BSSR` for admin routes, `SPA -REACT` for REST routes). The Postman CLI is at `/Users/ms_fel1x/.local/bin/postman`.

Required `.env` variables: `PORT` (default 3003), `MONGO_URL`, `SESSION_SECRET`, `SECRET_TOKEN`. The server only starts listening after Mongo connects ([src/server.ts](src/server.ts)).

## Architecture

Layering: **router → controller → service (`src/models/*.service.ts`) → Mongoose model (`src/schema/*.model.ts`)**. Note the naming: business logic lives in `src/models/`, while Mongoose schemas live in `src/schema/`. Types are in `src/libs/types/`, enums in `src/libs/enums/`.

- **Controllers** are plain objects typed as `T` (`{[key: string]: any}`) with methods attached (`memberController.login = async (req, res) => {...}`), default-exported. Services are classes instantiated at module top level in the controller.
- **Error handling**: services throw `new Errors(HttpCode.X, Message.Y)` ([src/libs/Errors.ts](src/libs/Errors.ts)); add new messages to the `Message` enum. Every REST controller uses the same catch block:
  ```ts
  if (err instanceof Errors) res.status(err.code).json(err);
  else res.status(Errors.standard.code).json(Errors.standard);
  ```
  Admin (SSR) controllers instead respond with `<script>alert(...); window.location.replace(...)</script>`.
- **Two auth mechanisms**:
  - Admin: `express-session` stored in MongoDB (`session` collection). `restaurantController.verifyRestaurant` checks `req.session.member.memberType === RESTAURANT`.
  - SPA: JWT in an `accessToken` cookie (lifetime `AUTH_TIMER` hours, [src/libs/config.ts](src/libs/config.ts)), created/verified by [src/models/Auth.service.ts](src/models/Auth.service.ts). `memberController.verifyAuth` requires a valid token and sets `req.member`; `memberController.retrieveAuth` sets `req.member` if present but never blocks (used e.g. for product view tracking).
- **IDs**: convert string ids with `shapeIntoMongooseObjectId` from `libs/config` before querying.
- **Uploads**: `makeUploader("members" | "products")` ([src/libs/utils/uploader.ts](src/libs/utils/uploader.ts)) writes uuid-named files to `./uploads/<folder>` (gitignored; folders must exist), served at `/uploads`.
- **Orders**: `Order` and `OrderItem` are separate collections; `OrderService.createOrder` computes total + delivery fee (5 if under 100) then inserts items. Reads use `aggregate` with `$lookup` to join items/products.
- **Product views**: `ProductService.getProduct` records a unique `View` per member/product via `ViewService` and increments `productViews`.

## Data model

- **Member**: `memberType` USER | RESTAURANT (only one RESTAURANT allowed), `memberStatus` ACTIVE | BLOCK | DELETE, unique `memberNick` / `memberPhone`, `memberPassword` (`select: false`, so login queries must project it), `memberPoints`.
- **Product**: `productStatus` PAUSE | PROCESS | DELETE (the SPA only sees PROCESS), `productCollection`, `productSize` (dishes) or `productVolume` (drinks), `productImages[]`, `productViews`. Unique index on name + size + volume.
- **Order** (collection `orders`) → **OrderItem** (collection `orderItems`, used by name in `$lookup`) → Product. `orderStatus` PAUSE | PROCESS | FINISH | DELETE; moving to PROCESS adds 1 to `memberPoints`.
- **View**: one per (member, product), used to count unique views.

Deletion is soft: records are set to status `DELETE` instead of being removed.

See [BLUEPRINT.md](BLUEPRINT.md) for the build order, layer templates, and a list of known bugs.

## Conventions

From the project standards in [src/train.ts](src/train.ts): camelCase for functions/variables, PascalCase for classes, kebab-case for folders/files, snake_case for CSS class names. Request logging is via morgan using `MORGAN_FORMAT`. Commit messages follow `feat: ...` / `fix: ...`.
