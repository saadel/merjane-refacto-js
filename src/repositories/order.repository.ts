import {type Cradle} from '@fastify/awilix';
import {eq} from 'drizzle-orm';
import {orders, type Product} from '@/db/schema.js';
import {type Database} from '@/db/type.js';

export class OrderRepository {
	private readonly db: Database;

	public constructor({db}: Pick<Cradle, 'db'>) {
		this.db = db;
	}

	public async findByIdWithProducts(orderId: number): Promise<{id: number; products: Product[]} | undefined> {
		const order = await this.db.query.orders.findFirst({
			where: eq(orders.id, orderId),
			with: {products: {with: {product: true}}},
		});

		return order && {id: order.id, products: order.products.map(({product}) => product)};
	}
}
