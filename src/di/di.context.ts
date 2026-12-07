import {diContainer} from '@fastify/awilix';
import {asClass, asValue} from 'awilix';
import {type FastifyBaseLogger, type FastifyInstance} from 'fastify';
import {type INotificationService} from '@/services/notifications.port.js';
import {NotificationService} from '@/services/impl/notification.service.js';
import {type Database} from '@/db/type.js';
import {ProductService} from '@/services/impl/product.service.js';
import {OrderService} from '@/services/impl/order.service.js';
import {ProductRepository} from '@/repositories/product.repository.js';
import {OrderRepository} from '@/repositories/order.repository.js';

declare module '@fastify/awilix' {

	interface Cradle { // eslint-disable-line @typescript-eslint/consistent-type-definitions
		logger: FastifyBaseLogger;
		db: Database;
		ns: INotificationService;
		productRepository: ProductRepository;
		orderRepository: OrderRepository;
		productService: ProductService;
		orderService: OrderService;
	}
}

export async function configureDiContext(
	server: FastifyInstance,
): Promise<void> {
	diContainer.register({
		logger: asValue(server.log),
		db: asValue(server.database),
		ns: asClass(NotificationService),
		productRepository: asClass(ProductRepository),
		orderRepository: asClass(OrderRepository),
		productService: asClass(ProductService),
		orderService: asClass(OrderService),
	});
}
