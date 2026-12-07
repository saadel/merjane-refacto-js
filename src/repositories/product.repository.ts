import {type Cradle} from '@fastify/awilix';
import {eq} from 'drizzle-orm';
import {products} from '@/db/schema.js';
import {type Database} from '@/db/type.js';

export class ProductRepository {
	private readonly db: Database;

	public constructor({db}: Pick<Cradle, 'db'>) {
		this.db = db;
	}

	public async updateAvailable(productId: number, available: number): Promise<void> {
		await this.db.update(products).set({available}).where(eq(products.id, productId));
	}
}
