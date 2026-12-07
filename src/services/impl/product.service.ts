import {type Cradle} from '@fastify/awilix';
import {type INotificationService} from '../notifications.port.js';
import {type Product} from '@/db/schema.js';
import {type ProductRepository} from '@/repositories/product.repository.js';

const DAY_IN_MS = 24 * 60 * 60 * 1000;

export class ProductService {
	private readonly notificationService: INotificationService;
	private readonly productRepository: ProductRepository;

	public constructor({ns, productRepository}: Pick<Cradle, 'ns' | 'productRepository'>) {
		this.notificationService = ns;
		this.productRepository = productRepository;
	}

	public async processOrderedProduct(product: Product, now: Date): Promise<void> {
		switch (product.type) {
			case 'NORMAL': {
				await this.processNormal(product);
				break;
			}

			case 'SEASONAL': {
				await this.processSeasonal(product, now);
				break;
			}

			case 'EXPIRABLE': {
				await this.processExpirable(product, now);
				break;
			}

			default: {
				break;
			}
		}
	}

	private async processNormal(product: Product): Promise<void> {
		if (product.available > 0) {
			await this.sellOne(product);
		} else if (product.leadTime > 0) {
			this.notificationService.sendDelayNotification(product.leadTime, product.name);
		}
	}

	// Missing dates keep the legacy meaning: no start date = season started, no end date = season over.
	private async processSeasonal(product: Product, now: Date): Promise<void> {
		const {seasonStartDate: start, seasonEndDate: end} = product;
		const isInSeason = (start === null || now > start) && end !== null && now < end;
		if (isInSeason && product.available > 0) {
			await this.sellOne(product);
			return;
		}

		const restockDate = new Date(now.getTime() + (product.leadTime * DAY_IN_MS));
		if (end === null || restockDate > end) {
			this.notificationService.sendOutOfStockNotification(product.name);
			await this.productRepository.updateAvailable(product.id, 0);
		} else if (start !== null && start > now) {
			this.notificationService.sendOutOfStockNotification(product.name);
		} else {
			this.notificationService.sendDelayNotification(product.leadTime, product.name);
		}
	}

	// Legacy: an out-of-stock product is handled as expired too.
	private async processExpirable(product: Product, now: Date): Promise<void> {
		const {expiryDate} = product;
		if (product.available > 0 && expiryDate !== null && expiryDate > now) {
			await this.sellOne(product);
			return;
		}

		// Legacy: a missing expiry date is sent as null, the notification port (not modifiable) declares Date.
		this.notificationService.sendExpirationNotification(product.name, expiryDate!);
		await this.productRepository.updateAvailable(product.id, 0);
	}

	private async sellOne(product: Product): Promise<void> {
		await this.productRepository.updateAvailable(product.id, product.available - 1);
	}
}
