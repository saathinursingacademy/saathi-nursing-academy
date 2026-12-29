import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';

export default {
  input: 'push-entry.js',
  output: {
    file: 'www/push.js',
    format: 'iife',
    name: 'SnaPush'
  },
  plugins: [resolve({ browser: true }), commonjs()]
};
