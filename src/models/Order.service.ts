import { ObjectId } from "mongoose";
import { shapeIntoMongooseObjectId } from "../libs/config";
import Errors, { HttpCode, Message } from "../libs/Errors";
import { Member } from "../libs/types/member";
import {
    Order,
    OrderInquiry,
    OrderItemInput,
    OrderUpdateInput,
} from "../libs/types/order";
import OrderModel from "../schema/Order.model";
import OrderItemModel from "../schema/OrderItem.model";
import MemberService from "./Member.service";
import { OrderStatus } from "../libs/enums/order.enum";
import ProductModel from "../schema/Product.model";
import { ProductStatus } from "../libs/enums/product.enum";

class OrderService {
    private readonly orderModel;
    private readonly orderItemModel;
    private readonly productModel;
    private readonly memberService;

    constructor() {
        this.orderModel = OrderModel;
        this.orderItemModel = OrderItemModel;
        this.productModel = ProductModel;
        this.memberService = new MemberService();
    }

    public async createOrder(
        member: Member,
        input: OrderItemInput[],
    ): Promise<Order> {
        const memberId = shapeIntoMongooseObjectId(member._id);

        if (!Array.isArray(input) || !input.length)
            throw new Errors(HttpCode.BAD_REQUEST, Message.CREATE_FAILED);

        // Narxni clientdan emas, databasedagi productdan olamiz
        const productIds = input.map((item) =>
            shapeIntoMongooseObjectId(item.productId),
        );
        const products = await this.productModel
            .find({
                _id: { $in: productIds },
                productStatus: ProductStatus.PROCESS,
            })
            .exec();
        const priceMap = new Map<string, number>(
            products.map((product) => [
                String(product._id),
                product.productPrice,
            ]),
        );

        for (const item of input) {
            const price = priceMap.get(String(item.productId));
            const quantity = Number(item.itemQuantity);
            if (price === undefined || !Number.isInteger(quantity) || quantity < 1)
                throw new Errors(HttpCode.BAD_REQUEST, Message.CREATE_FAILED);
            item.itemPrice = price;
            item.itemQuantity = quantity;
        }

        const amount = input.reduce(
            (accumulator: number, item: OrderItemInput) => {
                return accumulator + item.itemPrice * item.itemQuantity;
            },
            0,
        );
        const delivery = amount < 100 ? 5 : 0;

        try {
            const newOrder: Order = await this.orderModel.create({
                orderTotal: amount + delivery,
                orderDelivery: delivery,
                memberId: memberId,
            });

            const orderId = newOrder._id;
            console.log("orderId:", orderId);
            await this.recordOrderItems(orderId, input);

            return newOrder;
        } catch (err) {
            console.log("Error, model:createOrder:", err);
            throw new Errors(HttpCode.BAD_REQUEST, Message.CREATE_FAILED);
        }
    }

    private async recordOrderItems(
        orderId: ObjectId,
        input: OrderItemInput[],
    ): Promise<void> {
        const promisedList = input.map(async (item: OrderItemInput) => {
            item.orderId = orderId;
            item.productId = shapeIntoMongooseObjectId(item.productId);
            await this.orderItemModel.create(item);
            return "INSERTED";
        });

        const orderItemsState = await Promise.all(promisedList);
        console.log("orderItemsState", orderItemsState);
    }

    public async getMyOrders(
        member: Member,
        inquiry: OrderInquiry,
    ): Promise<Order[]> {
        const memberId = shapeIntoMongooseObjectId(member._id);
        const matches = {
            memberId: memberId,
            orderStatus: inquiry.orderStatus,
        };

        const result = await this.orderModel
            .aggregate([
                { $match: matches },
                { $sort: { updatedAt: -1 } },
                { $skip: (inquiry.page - 1) * inquiry.limit },
                { $limit: inquiry.limit },
                {
                    $lookup: {
                        from: "orderItems",
                        localField: "_id",
                        foreignField: "orderId",
                        as: "orderItems",
                    },
                },
                {
                    $lookup: {
                        from: "products",
                        localField: "orderItems.productId",
                        foreignField: "_id",
                        as: "productData",
                    },
                },
            ])
            .exec();
        if (!result)
            throw new Errors(HttpCode.NOT_FOUND, Message.NO_DATA_FOUND);

        return result;
    }

    public async updateOrder(
        member: Member,
        input: OrderUpdateInput,
    ): Promise<Order> {
        const memberId = shapeIntoMongooseObjectId(member._id),
            orderId = shapeIntoMongooseObjectId(input.orderId),
            orderStatus = input.orderStatus;

        // new: false => o'zgarishdan oldingi orderni qaytaradi, shunda avvalgi statusni bilamiz
        const previous = await this.orderModel
            .findOneAndUpdate(
                {
                    memberId: memberId,
                    _id: orderId,
                },
                { orderStatus: orderStatus },
                { new: false, runValidators: true },
            )
            .exec();
        if (!previous)
            throw new Errors(HttpCode.NOT_MODIFIED, Message.UPDATE_FAILED);

        // Point faqat birinchi marta PROCESS ga o'tganda beriladi
        if (
            orderStatus === OrderStatus.PROCESS &&
            previous.orderStatus !== OrderStatus.PROCESS
        ) {
            await this.memberService.addUserPoint(member, 1);
        }

        previous.orderStatus = orderStatus;
        return previous;
    }
}

export default OrderService;
