import fastifyPlugin from 'fastify-plugin';
import {serializerCompiler, validatorCompiler, type ZodTypeProvider} from 'fastify-type-provider-zod';
import {z} from 'zod';
import {OrderNotFoundError} from '@/services/impl/order.service.js';

export const orderController = fastifyPlugin(async server => {
	server.setValidatorCompiler(validatorCompiler);
	server.setSerializerCompiler(serializerCompiler);

	server.withTypeProvider<ZodTypeProvider>().post('/orders/:orderId/processOrder', {
		schema: {
			params: z.object({
				orderId: z.coerce.number(),
			}),
		},
	}, async (request, reply) => {
		const {orderId} = request.params;
		const orderService = server.diContainer.resolve('orderService');

		try {
			await orderService.processOrder(orderId);
		} catch (error) {
			if (error instanceof OrderNotFoundError) {
				await reply.code(404).send({message: error.message});
				return;
			}

			throw error;
		}

		await reply.send({orderId});
	});
});
