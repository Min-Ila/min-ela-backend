import 'reflect-metadata';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { RoutingService } from './dist/geography/services/routing.service.js';

const baseUrl = process.env.OSRM_BASE_URL;

assert.ok(baseUrl, 'OSRM_BASE_URL is required');

const service = new RoutingService(
  new ConfigService({
    OSRM_BASE_URL: baseUrl,
  }),
);

const damascusA = {
  latitude: 33.5138,
  longitude: 36.2765,
};

const damascusB = {
  latitude: 33.5212,
  longitude: 36.2901,
};

// Test 1: Real route
const route = await service.getRoute(damascusA, damascusB);

assert.ok(Number.isFinite(route.distanceMeters));
assert.ok(route.distanceMeters > 0);
assert.ok(Number.isFinite(route.durationSeconds));
assert.ok(route.durationSeconds > 0);

console.log('PASS: Real OSRM route', route);

// Business error assertion
async function expectBusinessError(label, action, code, status) {
  await assert.rejects(action, (error) => {
    assert.equal(error.code, code);
    assert.equal(error.getStatus(), status);
    return true;
  });

  console.log('PASS:', label, code, status);
}

// Test 2: Invalid coordinates
await expectBusinessError(
  'Invalid coordinates',
  () => service.getRoute({ latitude: 91, longitude: 36 }, damascusB),
  'INVALID_COORDINATES',
  400,
);

// Test 3: No road segment
await expectBusinessError(
  'No nearby road segment',
  () => service.getRoute({ latitude: 0, longitude: 0 }, damascusB),
  'ROUTE_NOT_FOUND',
  422,
);

// Test 4: OSRM unavailable
const unavailableUrl = process.env.OSRM_UNAVAILABLE_TEST_URL;

assert.ok(unavailableUrl, 'OSRM_UNAVAILABLE_TEST_URL is required');

const unavailableService = new RoutingService(
  new ConfigService({
    OSRM_BASE_URL: unavailableUrl,
  }),
);

await expectBusinessError(
  'OSRM unavailable',
  () => unavailableService.getRoute(damascusA, damascusB),
  'ROUTING_UNAVAILABLE',
  503,
);

console.log('\nALL REAL OSRM SMOKE TESTS PASSED');
