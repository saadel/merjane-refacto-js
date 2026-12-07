import {
	describe, it, expect, beforeEach,
} from 'vitest';
import {mockDeep, type DeepMockProxy} from 'vitest-mock-extended';
import {type ProductService} from './product.service.js';
import {OrderNotFoundError, OrderService} from './order.service.js';
import {type Product} from '@/db/schema.js';
import {type OrderRepository} from '@/repositories/order.repository.js';

const aProduct = (id: number): Product => ({
	id, name: `P${id}`, type: 'NORMAL', available: 1, leadTime: 0, expiryDate: null, seasonStartDate: null, seasonEndDate: null,
});

describe('OrderService', () => {
	let orderRepository: DeepMockProxy<OrderRepository>;
	let productService: DeepMockProxy<ProductService>;
	let orderService: OrderService;

	beforeEach(() => {
		orderRepository = mockDeep<OrderRepository>();
		productService = mockDeep<ProductService>();
		orderService = new OrderService({orderRepository, productService});
	});

	it('processes every product of the order, at the same instant', async () => {
		const products = [aProduct(1), aProduct(2)];
		orderRepository.findByIdWithProducts.mockResolvedValue({id: 7, products});

		await orderService.processOrder(7);

		const {calls} = productService.processOrderedProduct.mock;
		expect(calls.map(([product]) => product)).toEqual(products);
		expect(calls[0]![1]).toBe(calls[1]![1]);
	});

	it('throws OrderNotFoundError for an unknown order', async () => {
		orderRepository.findByIdWithProducts.mockResolvedValue(undefined);

		await expect(orderService.processOrder(42)).rejects.toBeInstanceOf(OrderNotFoundError);
	});

	it('stops at the first failing product (no transaction, legacy)', async () => {
		orderRepository.findByIdWithProducts.mockResolvedValue({id: 7, products: [aProduct(1), aProduct(2)]});
		productService.processOrderedProduct.mockRejectedValueOnce(new Error('boom'));

		await expect(orderService.processOrder(7)).rejects.toThrow('boom');
		expect(productService.processOrderedProduct).toHaveBeenCalledTimes(1);
	});
});
