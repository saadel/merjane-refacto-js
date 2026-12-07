import {
	describe, it, expect, beforeEach,
	afterEach,
} from 'vitest';
import {type FastifyInstance} from 'fastify';
import {eq} from 'drizzle-orm';
import {type DeepMockProxy, mockDeep} from 'vitest-mock-extended';
import {asValue} from 'awilix';
import {type INotificationService} from '@/services/notifications.port.js';
import {
	type Product,
	type ProductInsert,
	products,
	orders,
	ordersToProducts,
} from '@/db/schema.js';
import {type Database} from '@/db/type.js';
import {buildFastify} from '@/fastify.js';

const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number) => new Date(Date.now() + (days * DAY));

describe('OrderController Integration Tests', () => {
	let fastify: FastifyInstance;
	let database: Database;
	let notificationServiceMock: DeepMockProxy<INotificationService>;

	beforeEach(async () => {
		notificationServiceMock = mockDeep<INotificationService>();

		fastify = await buildFastify();
		fastify.diContainer.register({
			ns: asValue(notificationServiceMock as INotificationService),
		});
		await fastify.ready();
		database = fastify.database;
	});
	afterEach(async () => {
		await fastify.close();
	});

	function createOrder(productsToInsert: ProductInsert[]): number {
		return database.transaction(tx => {
			const productList = tx.insert(products).values(productsToInsert).returning({productId: products.id}).all();
			const order = tx.insert(orders).values([{}]).returning({orderId: orders.id}).get();
			tx.insert(ordersToProducts).values(productList.map(p => ({orderId: order.orderId, productId: p.productId}))).run();
			return order.orderId;
		});
	}

	// `fastify.inject` avoids real TCP sockets: no keep-alive socket can reach a previous test's server.
	async function processOrder(orderId: number) {
		const response = await fastify.inject({method: 'POST', url: `/orders/${orderId}/processOrder`});
		return {status: response.statusCode, headers: response.headers, body: response.json<unknown>()};
	}

	async function processSingleProduct(product: ProductInsert): Promise<Product> {
		const orderId = createOrder([product]);
		await processOrder(orderId).then(response => {
			expect(response.status).toBe(200);
		});
		const [stored] = await database.select().from(products).where(eq(products.name, product.name));
		return stored!;
	}

	it('ProcessOrderShouldReturn', async () => {
		const orderId = createOrder(createProducts());

		const response = await processOrder(orderId);

		expect(response.status).toBe(200);
		expect(response.headers['content-type']).toMatch(/application\/json/);
		expect(response.body).toEqual({orderId});
		const resultOrder = await database.query.orders.findFirst({where: eq(orders.id, orderId)});
		expect(resultOrder!.id).toBe(orderId);
	});

	it('should process a mixed order and apply every product rule', async () => {
		const orderId = createOrder(createProducts());

		const response = await processOrder(orderId);

		expect(response.status).toBe(200);

		const storedProducts = await database.select().from(products);
		const stock = Object.fromEntries(storedProducts.map(p => [p.name, p.available]));
		expect(stock).toEqual({
			'USB Cable': 29,
			'USB Dongle': 0,
			Butter: 29,
			Milk: 0,
			Watermelon: 29,
			Grapes: 30,
		});
		expect(notificationServiceMock.sendDelayNotification).toHaveBeenCalledOnce();
		expect(notificationServiceMock.sendDelayNotification).toHaveBeenCalledWith(10, 'USB Dongle');
		expect(notificationServiceMock.sendExpirationNotification).toHaveBeenCalledOnce();
		expect(notificationServiceMock.sendExpirationNotification).toHaveBeenCalledWith('Milk', expect.any(Date));
		expect(notificationServiceMock.sendOutOfStockNotification).toHaveBeenCalledOnce();
		expect(notificationServiceMock.sendOutOfStockNotification).toHaveBeenCalledWith('Grapes');
	});

	it('should return 404 when the order does not exist', async () => {
		const response = await processOrder(999);

		expect(response.status).toBe(404);
		expect(response.body).toEqual({message: 'Order 999 not found'});
	});

	it('should fail with a 500 when processing a product fails', async () => {
		notificationServiceMock.sendDelayNotification.mockImplementation(() => {
			throw new Error('notification provider down');
		});
		const orderId = createOrder([{
			leadTime: 10, available: 0, type: 'NORMAL', name: 'USB Dongle',
		}]);

		const response = await processOrder(orderId);

		expect(response.status).toBe(500);
	});

	it('should keep earlier products updated when a later product fails (no transaction, legacy behaviour)', async () => {
		notificationServiceMock.sendDelayNotification.mockImplementation(() => {
			throw new Error('notification provider down');
		});
		const orderId = createOrder([
			{
				leadTime: 15, available: 30, type: 'NORMAL', name: 'USB Cable',
			},
			{
				leadTime: 10, available: 0, type: 'NORMAL', name: 'USB Dongle',
			},
		]);

		const response = await processOrder(orderId);

		expect(response.status).toBe(500);
		const [cable] = await database.select().from(products).where(eq(products.name, 'USB Cable'));
		expect(cable!.available).toBe(29);
	});

	describe('NORMAL products', () => {
		it('should decrement stock when available', async () => {
			const product = await processSingleProduct({
				leadTime: 15, available: 30, type: 'NORMAL', name: 'USB Cable',
			});

			expect(product.available).toBe(29);
			expect(product.leadTime).toBe(15);
			expectNoNotification();
		});

		it('should notify a delay when out of stock', async () => {
			const product = await processSingleProduct({
				leadTime: 10, available: 0, type: 'NORMAL', name: 'USB Dongle',
			});

			expect(product.available).toBe(0);
			expect(product.leadTime).toBe(10);
			expect(notificationServiceMock.sendDelayNotification).toHaveBeenCalledWith(10, 'USB Dongle');
		});

		it('should do nothing when out of stock without lead time', async () => {
			const product = await processSingleProduct({
				leadTime: 0, available: 0, type: 'NORMAL', name: 'Discontinued item',
			});

			expect(product.available).toBe(0);
			expectNoNotification();
		});
	});

	describe('SEASONAL products', () => {
		it('should decrement stock when in season and available', async () => {
			const product = await processSingleProduct({
				leadTime: 15, available: 30, type: 'SEASONAL', name: 'Watermelon', seasonStartDate: daysFromNow(-2), seasonEndDate: daysFromNow(58),
			});

			expect(product.available).toBe(29);
			expectNoNotification();
		});

		it('should notify a delay when in season, out of stock and restock arrives before season end', async () => {
			const product = await processSingleProduct({
				leadTime: 15, available: 0, type: 'SEASONAL', name: 'Watermelon', seasonStartDate: daysFromNow(-2), seasonEndDate: daysFromNow(58),
			});

			expect(product.available).toBe(0);
			expect(notificationServiceMock.sendDelayNotification).toHaveBeenCalledWith(15, 'Watermelon');
			expect(notificationServiceMock.sendOutOfStockNotification).not.toHaveBeenCalled();
		});

		it('should be unavailable when restock would arrive after season end', async () => {
			const product = await processSingleProduct({
				leadTime: 30, available: 0, type: 'SEASONAL', name: 'Strawberry', seasonStartDate: daysFromNow(-2), seasonEndDate: daysFromNow(10),
			});

			expect(product.available).toBe(0);
			expect(notificationServiceMock.sendOutOfStockNotification).toHaveBeenCalledWith('Strawberry');
			expect(notificationServiceMock.sendDelayNotification).not.toHaveBeenCalled();
		});

		it('should be unavailable and reset stock when season is over', async () => {
			const product = await processSingleProduct({
				leadTime: 15, available: 30, type: 'SEASONAL', name: 'Cherry', seasonStartDate: daysFromNow(-60), seasonEndDate: daysFromNow(-1),
			});

			expect(product.available).toBe(0);
			expect(notificationServiceMock.sendOutOfStockNotification).toHaveBeenCalledWith('Cherry');
		});

		it('should be unavailable but keep stock when season has not started', async () => {
			const product = await processSingleProduct({
				leadTime: 15, available: 30, type: 'SEASONAL', name: 'Grapes', seasonStartDate: daysFromNow(180), seasonEndDate: daysFromNow(240),
			});

			expect(product.available).toBe(30);
			expect(notificationServiceMock.sendOutOfStockNotification).toHaveBeenCalledWith('Grapes');
		});
	});

	describe('EXPIRABLE products', () => {
		it('should decrement stock when not expired and available', async () => {
			const product = await processSingleProduct({
				leadTime: 15, available: 30, type: 'EXPIRABLE', name: 'Butter', expiryDate: daysFromNow(26),
			});

			expect(product.available).toBe(29);
			expectNoNotification();
		});

		it('should notify expiration and reset stock when expired', async () => {
			const expiryDate = daysFromNow(-2);
			const product = await processSingleProduct({
				leadTime: 90, available: 6, type: 'EXPIRABLE', name: 'Milk', expiryDate,
			});

			expect(product.available).toBe(0);
			expect(notificationServiceMock.sendExpirationNotification).toHaveBeenCalledWith('Milk', expiryDate);
		});

		it('should notify expiration when out of stock even if not expired (legacy behaviour)', async () => {
			const expiryDate = daysFromNow(10);
			const product = await processSingleProduct({
				leadTime: 5, available: 0, type: 'EXPIRABLE', name: 'Yogurt', expiryDate,
			});

			expect(product.available).toBe(0);
			expect(notificationServiceMock.sendExpirationNotification).toHaveBeenCalledWith('Yogurt', expiryDate);
			expect(notificationServiceMock.sendDelayNotification).not.toHaveBeenCalled();
		});
	});

	function expectNoNotification() {
		expect(notificationServiceMock.sendDelayNotification).not.toHaveBeenCalled();
		expect(notificationServiceMock.sendOutOfStockNotification).not.toHaveBeenCalled();
		expect(notificationServiceMock.sendExpirationNotification).not.toHaveBeenCalled();
	}

	function createProducts(): ProductInsert[] {
		return [
			{
				leadTime: 15, available: 30, type: 'NORMAL', name: 'USB Cable',
			},
			{
				leadTime: 10, available: 0, type: 'NORMAL', name: 'USB Dongle',
			},
			{
				leadTime: 15, available: 30, type: 'EXPIRABLE', name: 'Butter', expiryDate: daysFromNow(26),
			},
			{
				leadTime: 90, available: 6, type: 'EXPIRABLE', name: 'Milk', expiryDate: daysFromNow(-2),
			},
			{
				leadTime: 15, available: 30, type: 'SEASONAL', name: 'Watermelon', seasonStartDate: daysFromNow(-2), seasonEndDate: daysFromNow(58),
			},
			{
				leadTime: 15, available: 30, type: 'SEASONAL', name: 'Grapes', seasonStartDate: daysFromNow(180), seasonEndDate: daysFromNow(240),
			},
		];
	}
});
