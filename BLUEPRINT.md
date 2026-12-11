# Blueprint: building a new project like Burak

A recipe for building another backend with the same architecture as Burak: Express + TypeScript + MongoDB, with an EJS admin panel (BSSR) and a REST API for a React SPA. Copy this file into the new project and have Claude read it first.

## 1. Stack and setup

```bash
npm init -y
npm i express mongoose dotenv ejs express-session connect-mongodb-session cookie-parser cors morgan multer uuid bcryptjs jsonwebtoken moment
npm i -D typescript ts-node nodemon tsconfig-paths @types/express @types/express-session @types/connect-mongodb-session @types/cookie-parser @types/cors @types/morgan @types/multer @types/uuid @types/bcryptjs @types/jsonwebtoken
```

- `package.json` scripts: `"start": "ts-node src/server.ts"`, `"start:dev": "nodemon --exec ts-node src/server.ts"`, `"build": "tsc"`, `"train": "nodemon --exec ts-node src/train.ts"`.
- `tsconfig.json`: target ES2020, module/moduleResolution NodeNext, rootDir `./src`, outDir `./dist`, strict, esModuleInterop.
- `.env`: `PORT`, `MONGO_URL`, `SESSION_SECRET`, `SECRET_TOKEN`.
- `.gitignore`: `node_modules`, `dist`, `.env`, `uploads`. Create `uploads/<folder>` directories by hand, because multer won't create them.

## 2. Folder layout

```
src/
  server.ts            dotenv → mongoose.connect → app.listen
  app.ts               middleware, sessions, views, routers
  router.ts            SPA REST API  (mounted at "/")
  router-admin.ts      BSSR admin    (mounted at "/admin")
  train.ts             scratch/practice file + project standards comment
  controllers/         <entity>.controller.ts  (+ restaurant.controller.ts for admin pages)
  models/              <Entity>.service.ts      ← business logic (classes)
  schema/              <Entity>.model.ts        ← Mongoose schemas
  libs/
    Errors.ts          HttpCode enum, Message enum, Errors class
    config.ts          AUTH_TIMER, MORGAN_FORMAT, shapeIntoMongooseObjectId
    types/             common.ts (T), <entity>.ts interfaces
    enums/             <entity>.enum.ts
    utils/uploader.ts  makeUploader(folder) → multer
  views/               EJS pages + includes/header.ejs, footer.ejs
  public/              css/, js/ (jQuery + axios), img/
postman/collections/   BSSR/ and SPA -REACT/ request files
```

Naming: camelCase for functions and variables, PascalCase for classes, kebab-case for files and folders, snake_case for CSS classes. Every field is prefixed with its entity name (`memberNick`, `productPrice`, `orderTotal`).

## 3. Build order (the order Burak was built in, from its git history)

1. Initial setup, `.env`, and the `train.ts` area
2. Connect MongoDB with mongoose in `server.ts`
3. Express app in `app.ts`: static files, urlencoded, json, cookieParser, morgan
4. Routers and the member controller, then `Member.service`, then the Member schema
5. Project standards (written in `train.ts`), `Errors.ts`, and enums
6. Admin signup/login (`processSignup`/`processLogin`) plus EJS pages with a shared header and footer
7. `express-session` stored in MongoDB, `res.locals.member`, `checkAuthSession`, logout
8. Product schema, the multer uploader, and admin product create/list/update
9. Admin user list and user status update (jQuery + axios calling `/admin/user/edit`)
10. JWT: `Auth.service` (`createToken`/`checkAuth`), the `accessToken` cookie, and the `verifyAuth`/`retrieveAuth` middleware
11. SPA member APIs: detail, update (with image), top users, restaurant
12. SPA product APIs: list (aggregate with match/sort/skip/limit) and detail (with View tracking)
13. Order + OrderItem schemas, then createOrder, getMyOrders ($lookup), and updateOrder (adds points)
14. CORS for the React app: `cors({ credentials: true, origin: true })`

## 4. Layer templates

**Schema** (`src/schema/Product.model.ts`)
```ts
import mongoose, { Schema } from "mongoose";
import { ProductStatus } from "../libs/enums/product.enum";

const productSchema = new Schema(
    {
        productStatus: { type: String, enum: ProductStatus, default: ProductStatus.PAUSE },
        productName: { type: String, required: true },
        productImages: { type: [String], default: [] },
    },
    { timestamps: true }, // add collection: "orderItems" when the name must be fixed for $lookup
);
export default mongoose.model("Product", productSchema);
```

**Types** (`src/libs/types/product.ts`): write `Product` (the full document with `_id`, `createdAt`, `updatedAt`), `ProductInput` (create), `ProductUpdateInput` (all optional plus `_id`), and `ProductInquiry` (`page`, `limit`, `order`, filters).

**Service** (`src/models/Product.service.ts`)
```ts
class ProductService {
    private readonly productModel;
    constructor() { this.productModel = ProductModel; }

    /* SPA */
    public async getProduct(id: string): Promise<Product> {
        const productId = shapeIntoMongooseObjectId(id);
        const result = await this.productModel.findOne({ _id: productId }).exec(); // always await
        if (!result) throw new Errors(HttpCode.NOT_FOUND, Message.NO_DATA_FOUND);
        return result;
    }

    /* SSR */
    public async createNewProduct(input: ProductInput): Promise<Product> {
        try { return await this.productModel.create(input); }
        catch (err) { throw new Errors(HttpCode.BAD_REQUEST, Message.CREATE_FAILED); }
    }
}
export default ProductService;
```

**Controller (REST)**
```ts
const productService = new ProductService();
const productController: T = {};

productController.getProduct = async (req: ExtendedRequest, res: Response) => {
    try {
        console.log("getProduct");
        const result = await productService.getProduct(req.params.id);
        res.status(HttpCode.OK).json(result);
    } catch (err) {
        console.log("Error, getProduct:", err);
        if (err instanceof Errors) res.status(err.code).json(err);
        else res.status(Errors.standard.code).json(Errors.standard);
    }
};
export default productController;
```

**Controller (admin/EJS)**: on success use `res.render("page", { data })`, `res.redirect(...)`, or `res.json({ data: result })` for the axios calls. On error use
```ts
res.send(`<script> alert("${message}"); window.location.replace('/admin/...') </script>`);
```

**Routes**
```ts
router.get("/product/:id", memberController.retrieveAuth, productController.getProduct);  // optional auth
router.post("/order/create", memberController.verifyAuth, orderController.createOrder);   // required auth
router.post("/member/update", memberController.verifyAuth, uploader("members").single("memberImage"), memberController.updateMember);
routerAdmin.post("/product/create", restaurantController.verifyRestaurant, makeUploader("products").array("productImages", 5), productController.createNewProduct);
```

## 5. Key mechanisms

- **Admin auth (sessions):** on login, `req.session.member = result; req.session.save(() => res.redirect(...))`. `verifyRestaurant` checks `req.session.member.memberType === RESTAURANT`. Only one RESTAURANT member may exist (`processSignup` rejects a second one). The middleware in `app.ts` sets `res.locals.member`, which lets EJS use `<% if (!member) { %>`.
- **SPA auth (JWT):** `jwt.sign(member, SECRET_TOKEN, { expiresIn: "24h" })` creates a token, which is set as the `accessToken` cookie (`maxAge: AUTH_TIMER*3600*1000`). `verifyAuth` reads `req.cookies.accessToken`, sets `req.member`, and returns 401 when there is no token. `retrieveAuth` does the same but always calls `next()`. Logout overwrites the cookie with `maxAge: 0`.
- **Pagination query:** `?order=createdAt&page=1&limit=8&productCollection=DISH&search=x`. The controller converts these with `Number()`. The service runs `aggregate([{ $match }, { $sort }, { $skip: (page-1)*limit }, { $limit: limit }])`.
- **Unique view counting:** a `View` document `{ viewGroup, memberId, viewRefId }`. If none exists, the service inserts one and runs `$inc: { productViews: 1 }`.
- **Orders:** the order total is computed from the items, and a delivery fee of 5 is added when the total is under 100. The order is created first, then its items with `Promise.all`. Reads join the items with `$lookup` from `orderItems` and then from `products`. Setting an order to PROCESS adds 1 to `memberPoints`.
- **Soft delete:** statuses use `DELETE` instead of removing documents (MemberStatus ACTIVE/BLOCK/DELETE, ProductStatus PAUSE/PROCESS/DELETE, OrderStatus PAUSE/PROCESS/FINISH/DELETE). SPA queries filter to active/PROCESS records.
- **Passwords:** bcrypt hash with `genSalt()`. The schema field has `select: false`, so login must select it explicitly: `findOne(..., { memberNick: 1, memberPassword: 1, memberStatus: 1 })`.

## 6. Mistakes found in Burak, to avoid this time

Items 1, 3, 4 and 5 are now fixed in Burak (see `Member.service.ts` and `Order.service.ts` for the correct versions). The others are still open.

1. **Missing `await`** in `getMyOrders`, `updateMember` and `getTopUsers`. Without it, `if (!result)` checks a Promise and the not-found error never fires. Always `await ... .exec()`.
2. **Aggregate returns `[]`, never `null`.** Check `result.length` if an empty result should count as an error.
3. **No field whitelist on updates.** `updateMember` passes `req.body` straight to `findOneAndUpdate`, so a user can change their own `memberStatus`, `memberType` or `memberPoints`. Pick the allowed fields explicitly.
4. **The client sets `itemPrice`** in createOrder. Look the price up from the Product instead.
5. **Points can be farmed:** setting an order to PROCESS again adds points each time. Check the previous status first.
6. **`new RegExp(userInput)`** in search. Escape the input first.
7. **The JWT contains the whole member,** and the cookie has `httpOnly: false`. Sign only `_id`, `memberNick` and `memberType`.
8. **Order and items are written without a transaction,** so a failure partway through leaves an order with no items.
9. **`req.file.path.replace(/\\/, "//")`** only replaces the first backslash. Use `/\\/g` and `"/"`.

## 7. Testing

There are no automated tests. Every endpoint gets a Postman request saved in `postman/collections/<BSSR | SPA -REACT>/<entity>- <action>.request.yaml`. Run them with the Postman CLI (`/Users/ms_fel1x/.local/bin/postman`) against `localhost:<PORT>`.
