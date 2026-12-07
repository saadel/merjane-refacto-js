import {type UserConfig, mergeConfig} from 'vitest/config';
import {baseConfig} from './vitest.config.base.js';

export default mergeConfig<UserConfig, Partial<UserConfig>>(baseConfig, {
	test: {
		include: ['**/*.integration.spec.ts'],
		setupFiles: ['src/utils/test-utils/integration-test-setup.ts'],
		// Vitest 1.x runs hooks in parallel by default: the setup file would create/delete the database
		// while the test opens/closes its connection. Run them in order instead (create → open, close → delete).
		sequence: {hooks: 'stack'},
		minWorkers: 1,
		maxWorkers: 1,
	},
});
