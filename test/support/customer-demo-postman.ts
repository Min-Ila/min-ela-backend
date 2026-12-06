/** Only customer requests from the existing collection, plus examples for the
 * four enabled-only operations and service-specific draft commands. */
interface Header {
  key: string;
  value: string;
}
interface Request {
  method: string;
  url: string;
  header?: Header[];
  description?: string;
  body?: { mode: string; raw: string; options?: object };
  [key: string]: unknown;
}
interface Item {
  name: string;
  request: Request;
  response?: unknown[];
}
interface Group {
  name: string;
  item: Item[];
  auth?: unknown;
}
interface Variable {
  key: string;
  value: string;
  description?: string;
  type?: string;
}
interface Collection {
  info: { name: string; description: string; schema: string };
  auth: unknown;
  variable: Variable[];
  item: Group[];
}

const base = '{{baseUrl}}/v1';
const order = base + '/orders/{{orderId}}';
const version = '{{orderVersion}}';
const numberVars = new Set([
  'serviceId',
  'packageId',
  'orderVersion',
  'boxQuantity',
  'roomsCount',
]);
function request(
  name: string,
  method: string,
  url: string,
  description: string,
  body?: object,
  key?: string,
): Item {
  const header = [{ key: 'Accept', value: 'application/json' }];
  if (body) header.push({ key: 'Content-Type', value: 'application/json' });
  if (key) header.push({ key: 'Idempotency-Key', value: `{{${key}}}` });
  return {
    name,
    request: {
      method,
      url,
      description,
      header,
      ...(body
        ? {
            body: {
              mode: 'raw',
              raw: JSON.stringify(body, null, 2).replace(
                /"\{\{(\w+)\}\}"/g,
                (match, key: string) =>
                  numberVars.has(key) ? `{{${key}}}` : match,
              ),
              options: { raw: { language: 'json' } },
            },
          }
        : {}),
    },
    response: [],
  };
}
const phase = (name: string) => ({
  startAt: `{{${name}StartAt}}`,
  endAt: `{{${name}EndAt}}`,
});
const moving = phase('moving');
const boxDelivery = phase('boxDelivery');
const boxReturn = phase('boxReturn');
const movingAddresses = {
  originAddressId: '{{originAddressId}}',
  destinationAddressId: '{{destinationAddressId}}',
};
const save = (name: string, description: string, body: object) =>
  request(
    name,
    'PATCH',
    order,
    description,
    { expectedVersion: version, ...body },
    'orderUpdateKey',
  );

export function buildCustomerDemoPostman(original: unknown): Collection {
  // The source is the repository-owned checked-in Postman collection.
  const collection = structuredClone(original) as Collection;
  collection.info.name = 'Min-Ila — Customer MVP (development)';
  collection.info.description =
    'Customer-only requests for isolated development with DEMO_CUSTOMER_FLOW=true. Use your actual customer access token, covered saved addresses, Catalog IDs and future server-provided windows. Set private variables locally. Do not run all mutating examples as a batch.';
  collection.item = collection.item.filter((group) =>
    group.item.every(
      ({ request }) =>
        !/^\{\{(?:baseUrl|staffBaseUrl)\}\}\/v1\/(admin|staff-)/.test(
          request.url,
        ),
    ),
  );
  const orders = collection.item.find(
    (group) => group.name === 'Customer - Orders',
  )!;
  for (const item of orders.item) {
    if (item.name === 'Get draft details') {
      item.name = 'Get my order details';
      item.request.description =
        'DRAFT returns saved editable data and requirements; subsequent states return immutable saved requestDetails, stops and milestones. Poll every 3–5 seconds until CLOSED/CANCELLED during demo.';
    }
    if (item.name === 'Request Furniture Moving quote') {
      item.name = 'Request quote (all four services)';
      item.request.description =
        'CUS-016. Use latest order version, a unique key, completed draft, applicable phases and effective pricing fixtures. Consultation first uses CUS-024, not this command. Demo tax is calculated on service only; deposit is separate. Read current order version and active quote before accepting.';
    }
  }
  orders.item.push(
    request(
      'List my orders',
      'GET',
      base + '/orders?page=1&limit=20',
      'All owned orders, including DRAFT and CLOSED.',
    ),
    save(
      'Furniture Moving — Single Trip',
      'Use existing owned origin/destination addresses and a selected future moving window. The backend derives tripCount=1.',
      {
        addresses: movingAddresses,
        windows: { moving },
        inspectionRequested: false,
      },
    ),
    save(
      'Furniture Moving — Consultation',
      'Save inspectionRequested=true; then use Request assessment, not Request quote.',
      {
        addresses: movingAddresses,
        windows: { moving },
        inspectionRequested: true,
      },
    ),
    save(
      'Box Rental — full draft example',
      'Use actual box delivery and return addresses and selected future windows; return after delivery.',
      {
        addresses: {
          boxDeliveryAddressId: '{{boxDeliveryAddressId}}',
          boxReturnAddressId: '{{boxReturnAddressId}}',
        },
        windows: { boxDelivery, boxReturn },
        boxQuantity: '{{boxQuantity}}',
      },
    ),
    save(
      'Box Rental + Moving — full draft example',
      'Delivery before move before return. Optional PACKING only if selected and supported.',
      {
        addresses: movingAddresses,
        windows: { boxDelivery, moving, boxReturn },
        boxQuantity: '{{boxQuantity}}',
      },
    ),
    save(
      'Full Moving — package with boxes',
      'Use active package from Catalog, rooms count, and three ordered future phase windows. The package fixes box count and trip count. No separate boxQuantity or inspectionRequested.',
      {
        packageId: '{{packageId}}',
        addresses: movingAddresses,
        propertyDetails: { roomsCount: '{{roomsCount}}' },
        windows: { boxDelivery, moving, boxReturn },
      },
    ),
    save(
      'Save optional calculator and chosen quantity',
      'Box Rental or Box Rental + Moving only. The estimate is an editable recommendation, not a price.',
      {
        boxQuantity: '{{boxQuantity}}',
        boxCalculator: {
          propertyType: 'HOME',
          roomsCount: '{{roomsCount}}',
          density: 'medium',
        },
      },
    ),
    save(
      'Save optional temporary storage',
      'Where applicable, use valid storage calendar dates; end date exclusive.',
      {
        temporaryStorage: {
          requested: true,
          storageStartDate: '{{storageStartDate}}',
          storageEndDate: '{{storageEndDate}}',
        },
      },
    ),
    request(
      'Request assessment',
      'POST',
      order + '/assessment-request',
      'CUS-024. Furniture Moving consultation only. Poll GET order until AWAITING_APPROVAL; then GET quote history. Do not request another quote while assessment is pending.',
      { expectedVersion: version },
    ),
    request(
      'Accept final quote',
      'POST',
      order + '/quotes/{{quoteId}}/accept',
      'CUS-019. Only for ACTIVE FINAL exposing ACCEPT. Use current order version and actual requestHash. Explicit customer consent required; use one key per action. Returns CONFIRMED; poll order and timeline.',
      {
        expectedVersion: version,
        requestHash: '{{requestHash}}',
        consent: true,
      },
      'quoteAcceptKey',
    ),
  );
  collection.item.push({
    name: 'Customer - Availability and calculator',
    item: [
      request(
        'Available candidate windows',
        'GET',
        base +
          '/availability/windows?serviceId={{serviceId}}&areaId={{areaId}}&date={{availabilityDate}}&phase={{availabilityPhase}}',
        'CUS-023. Use future date, covered area and applicable phase (boxDelivery, moving, boxReturn). Candidate windows are not a reservation; copy selected startAt/endAt into draft.',
      ),
      request(
        'Estimate boxes',
        'POST',
        base + '/box-calculator/estimate',
        'CUS-022. Box Rental / Box Rental + Moving only. HOME or OFFICE, roomsCount 1–200 and low/medium/high. Optional recommendation; choose actual boxQuantity separately.',
        {
          serviceId: '{{serviceId}}',
          propertyType: 'HOME',
          roomsCount: '{{roomsCount}}',
          density: 'medium',
        },
      ),
    ],
  });
  // Keep only the variables referenced by the exported examples, and never
  // copy hypothetical current values, credentials or test account identifiers.
  const refs = new Set(
    [
      ...JSON.stringify({
        auth: collection.auth,
        item: collection.item,
      }).matchAll(/\{\{(\w+)\}\}/g),
    ].map((m) => m[1]),
  );
  const prior = new Map(collection.variable.map((v) => [v.key, v]));
  collection.variable = [...refs].sort().map((key) => ({
    ...prior.get(key),
    key,
    value: key === 'baseUrl' ? 'http://localhost:3000' : '',
  }));
  return collection;
}
