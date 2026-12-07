import {type Cradle} from '@fastify/awilix';

export class OrderNotFoundError extends Error {
	public constructor(orderId: number) {
		super(`Order ${orderId} not found`);
		this.name = 'OrderNotFoundError';
	}
}

export class OrderService {
	private readonly orderRepository: Cradle['orderRepository'];
	private readonly productService: Cradle['productService'];

	public constructor({orderRepository, productService}: Pick<Cradle, 'orderRepository' | 'productService'>) {
		this.orderRepository = orderRepository;
		this.productService = productService;
	}

	public async processOrder(orderId: number): Promise<void> {
		const order = await this.orderRepository.findByIdWithProducts(orderId);
		if (!order) {
			throw new OrderNotFoundError(orderId);
		}

		// All products of an order are evaluated at the same instant.
		const now = new Date();
		for (const product of order.products) {
			await this.productService.processOrderedProduct(product, now); // eslint-disable-line no-await-in-loop
		}
	}
}
