import {describe, it, expect} from 'vitest';
import {mockDeep} from 'vitest-mock-extended';
import {type INotificationService} from '../notifications.port.js';
import {ProductService} from './product.service.js';
import {type Product} from '@/db/schema.js';
import {type ProductRepository} from '@/repositories/product.repository.js';

const NOW = new Date('2026-06-15T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number) => new Date(NOW.getTime() + (days * DAY));

// What processing a product does: its stock afterwards and the notifications sent.
type Effects = {available: number; notifications: string[]};

const delay = (leadTime: number, name: string) => `delay:${leadTime}:${name}`;
const outOfStock = (name: string) => `outOfStock:${name}`;
const expiration = (name: string, date: Date | undefined) => `expiration:${name}:${date?.toISOString() ?? 'none'}`;

function aProduct(overrides: Partial<Product>): Product {
	return {
		id: 1,
		name: 'P',
		type: 'NORMAL',
		available: 10,
		leadTime: 15,
		expiryDate: null,
		seasonStartDate: null,
		seasonEndDate: null,
		...overrides,
	};
}

async function process(product: Product): Promise<Effects> {
	const effects: Effects = {available: product.available, notifications: []};
	const ns: INotificationService = {
		sendDelayNotification: (leadTime, name) => effects.notifications.push(delay(leadTime, name)),
		sendOutOfStockNotification: name => effects.notifications.push(outOfStock(name)),
		sendExpirationNotification: (name, date) => effects.notifications.push(expiration(name, date ?? undefined)),
	};
	const productRepository = mockDeep<ProductRepository>();
	productRepository.updateAvailable.mockImplementation(async (_id, available) => {
		effects.available = available;
	});

	await new ProductService({ns, productRepository}).processOrderedProduct(product, NOW);
	return effects;
}

const inSeason = {type: 'SEASONAL', seasonStartDate: daysFromNow(-10), seasonEndDate: daysFromNow(60)};

describe('ProductService', () => {
	/* eslint-disable object-curly-newline -- one case per line, read as a table */
	it.each<[string, Partial<Product>, Effects]>([
		['NORMAL in stock: sells one unit', {available: 10}, {available: 9, notifications: []}],
		['NORMAL out of stock: announces the delay', {available: 0, leadTime: 15}, {available: 0, notifications: [delay(15, 'P')]}],
		['NORMAL out of stock without lead time: does nothing', {available: 0, leadTime: 0}, {available: 0, notifications: []}],

		['SEASONAL in season and in stock: sells one unit', {...inSeason, available: 5}, {available: 4, notifications: []}],
		['SEASONAL out of stock, restock before season end: announces the delay', {...inSeason, available: 0, leadTime: 15}, {available: 0, notifications: [delay(15, 'P')]}],
		['SEASONAL out of stock, restock exactly at season end: announces the delay', {...inSeason, available: 0, leadTime: 60}, {available: 0, notifications: [delay(60, 'P')]}],
		['SEASONAL out of stock, restock after season end: unavailable', {...inSeason, available: 0, leadTime: 61}, {available: 0, notifications: [outOfStock('P')]}],
		['SEASONAL season over: unavailable, stock cleared', {type: 'SEASONAL', available: 5, seasonStartDate: daysFromNow(-60), seasonEndDate: daysFromNow(-1)}, {available: 0, notifications: [outOfStock('P')]}],
		['SEASONAL season not started: unavailable, stock kept', {type: 'SEASONAL', available: 5, seasonStartDate: daysFromNow(30), seasonEndDate: daysFromNow(90)}, {available: 5, notifications: [outOfStock('P')]}],
		['SEASONAL not started and restock after season end: stock cleared', {type: 'SEASONAL', available: 5, leadTime: 100, seasonStartDate: daysFromNow(30), seasonEndDate: daysFromNow(90)}, {available: 0, notifications: [outOfStock('P')]}],
		['SEASONAL exactly at season start: not sold, delay (legacy)', {type: 'SEASONAL', available: 5, seasonStartDate: NOW, seasonEndDate: daysFromNow(60)}, {available: 5, notifications: [delay(15, 'P')]}],
		['SEASONAL exactly at season end: not sold, stock cleared (legacy)', {type: 'SEASONAL', available: 5, seasonStartDate: daysFromNow(-60), seasonEndDate: NOW}, {available: 0, notifications: [outOfStock('P')]}],
		['SEASONAL without start date: season started (legacy)', {type: 'SEASONAL', available: 3, seasonEndDate: daysFromNow(14)}, {available: 2, notifications: []}],
		['SEASONAL without end date: season over (legacy)', {type: 'SEASONAL', available: 3, seasonStartDate: daysFromNow(-10)}, {available: 0, notifications: [outOfStock('P')]}],

		['EXPIRABLE not expired and in stock: sells one unit', {type: 'EXPIRABLE', available: 3, expiryDate: daysFromNow(5)}, {available: 2, notifications: []}],
		['EXPIRABLE expired: stock cleared and notified', {type: 'EXPIRABLE', available: 3, expiryDate: daysFromNow(-1)}, {available: 0, notifications: [expiration('P', daysFromNow(-1))]}],
		['EXPIRABLE expiring now: expired', {type: 'EXPIRABLE', available: 3, expiryDate: NOW}, {available: 0, notifications: [expiration('P', NOW)]}],
		['EXPIRABLE out of stock, not expired: handled as expired (legacy)', {type: 'EXPIRABLE', available: 0, expiryDate: daysFromNow(5)}, {available: 0, notifications: [expiration('P', daysFromNow(5))]}],
		['EXPIRABLE without expiry date: expired, notified without date (legacy)', {type: 'EXPIRABLE', available: 3}, {available: 0, notifications: [expiration('P', undefined)]}],

		['unknown type: does nothing', {type: 'OTHER', available: 3}, {available: 3, notifications: []}],
	])('%s', async (_, overrides, expected) => {
		/* eslint-enable object-curly-newline */
		expect(await process(aProduct(overrides))).toEqual(expected);
	});

	it('behaves like the legacy code for every combination of type, stock, lead time and dates', async () => {
		const dates = [null, ...[-200, -30, -1, 0, 1, 14, 30, 200].map(days => daysFromNow(days))];
		const products: Product[] = [];
		for (const available of [0, 1, 5]) {
			for (const leadTime of [0, 1, 15, 100]) {
				products.push(aProduct({type: 'NORMAL', available, leadTime}), aProduct({type: 'OTHER', available, leadTime}));
				for (const date of dates) {
					products.push(aProduct({
						type: 'EXPIRABLE', available, leadTime, expiryDate: date,
					}));
					for (const seasonEndDate of dates) {
						products.push(aProduct({
							type: 'SEASONAL', available, leadTime, seasonStartDate: date, seasonEndDate,
						}));
					}
				}
			}
		}

		const divergences = [];
		for (const product of products) {
			const [actual, expected] = [await process(product), legacyProcess(product)]; // eslint-disable-line no-await-in-loop
			if (JSON.stringify(actual) !== JSON.stringify(expected)) {
				divergences.push({product, expected, actual});
			}
		}

		expect(divergences).toEqual([]);
	});
});

/**
 * The legacy implementation (controller + ProductService before refactoring), kept as a reference.
 * `Number(date)` reproduces JavaScript's `date > null` comparison, where null counts as 0.
 */
function legacyProcess(product: Product): Effects {
	const p = {...product};
	const notifications: string[] = [];
	const now = Number(NOW);

	switch (p.type) {
		case 'NORMAL': {
			if (p.available > 0) {
				p.available -= 1;
			} else if (p.leadTime > 0) {
				notifications.push(delay(p.leadTime, p.name));
			}

			break;
		}

		case 'SEASONAL': {
			if (now > Number(p.seasonStartDate) && now < Number(p.seasonEndDate) && p.available > 0) {
				p.available -= 1;
			} else if (now + (p.leadTime * DAY) > Number(p.seasonEndDate)) {
				notifications.push(outOfStock(p.name));
				p.available = 0;
			} else if (Number(p.seasonStartDate) > now) {
				notifications.push(outOfStock(p.name));
			} else {
				notifications.push(delay(p.leadTime, p.name));
			}

			break;
		}

		case 'EXPIRABLE': {
			if (p.available > 0 && Number(p.expiryDate) > now) {
				p.available -= 1;
			} else {
				notifications.push(expiration(p.name, p.expiryDate ?? undefined));
				p.available = 0;
			}

			break;
		}

		default: {
			break;
		}
	}

	return {available: p.available, notifications};
}
