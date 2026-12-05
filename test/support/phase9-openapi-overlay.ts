// Design overlay from Phase 9 section 31. Keep this comparison input versioned.
export function phase9OpenApi(baseline: any) {
  const o = JSON.parse(JSON.stringify(baseline));
  const schemas: Record<string, any> = o.components.schemas;
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const str = (maxLength: number, minLength = 1) => ({
    type: 'string',
    minLength,
    maxLength,
  });
  const en = (...values: string[]) => ({ type: 'string', enum: values });
  const obj = (
    properties: Record<string, any>,
    required = Object.keys(properties),
  ) => ({ type: 'object', additionalProperties: false, properties, required });
  const arr = (items: any, maxItems?: number) => ({
    type: 'array',
    items,
    ...(maxItems === undefined ? {} : { maxItems }),
  });
  const nullable = (schema: any) => ({
    ...schema,
    nullable: true,
    ...(schema.enum ? { enum: [...schema.enum, null] } : {}),
  });
  const one = (...variants: any[]) => ({ oneOf: variants });
  const int = (minimum: number, maximum: number) => ({
    type: 'integer',
    minimum,
    maximum,
  });
  const num = (minimum: number, maximum: number) => ({
    type: 'number',
    minimum,
    maximum,
  });
  const bool = { type: 'boolean' };
  const uuid = { type: 'string', format: 'uuid' };
  const date = { type: 'string', format: 'date-time' };
  const url = { type: 'string', format: 'uri' };
  const big = {
    type: 'string',
    pattern: '^[1-9][0-9]{0,18}$',
    description: 'Positive decimal bigint no greater than 9223372036854775807',
  };
  const id32 = { ...int(1, 2147483647), format: 'int32' };
  const count = int(0, Number.MAX_SAFE_INTEGER);
  const role = en('ADMIN', 'OPERATIONS', 'INVENTORY', 'FIELD_TEAM_LEADER');
  const roleCode = en(...role.enum, 'CUSTOMER');
  const status = en('ACTIVE', 'SUSPENDED', 'DEACTIVATED');
  const reason = en(
    'SECURITY',
    'POLICY',
    'EMPLOYMENT',
    'DATA_CORRECTION',
    'OPERATIONS',
  );
  const purpose = en('CUSTOMER_SUPPORT', 'SECURITY_REVIEW');
  const auditPurpose = en('AUDIT_REVIEW', 'SECURITY_REVIEW');
  const work = en(
    'NONE',
    'QUEUED',
    'RUNNING',
    'CONFIRMED',
    'RETRY_SCHEDULED',
    'FAILED',
    'REVIEW_REQUIRED',
  );
  const category = en('BUSINESS', 'SECURITY');
  const actor = en(
    'USER',
    'SYSTEM',
    'WORKER',
    'BOOTSTRAP',
    'RECOVERY_APPROVER',
    'RECOVERY_EXECUTOR',
  );
  const code = { type: 'string', pattern: '^[0-9]{6}$' };
  const secret = { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' };
  const email = { ...str(254), format: 'email' };
  const phone = str(40);
  const canonicalPhone = { type: 'string', pattern: '^\\+9639[0-9]{8}$' };
  const lat = {
    ...num(-90, 90),
    description: 'Finite decimal with at most six fractional places',
  };
  const lon = {
    ...num(-180, 180),
    description: 'Finite decimal with at most six fractional places',
  };
  const warehouseCode = {
    ...str(30),
    pattern: '^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$',
  };
  const pages = {
    page: { ...int(1, 1000), default: 1 },
    limit: { ...int(1, 100), default: 20 },
  };
  const directory = { ...pages, id: uuid, name: str(100, 2), status };
  const timestampAndCsrf = { expiresAt: date, csrfToken: secret };
  const challenge = { challengeId: uuid, expiresAt: date };
  const customerFields = {
    id: uuid,
    firstName: str(100),
    lastName: str(100),
    status,
    createdAt: date,
    providerOperation: work,
  };
  const keyPattern = { ...str(200), pattern: '^[A-Za-z0-9._~-]+$' };
  const filePurpose = en('SERVICE_COVER', 'PACKAGE_COVER');
  const mime = en('image/avif', 'image/webp', 'image/jpeg', 'image/png');
  const bytes = int(1, 5242880);
  const pg = (item: string) =>
    obj({
      items: arr(ref(item), 100),
      total: count,
      page: id32,
      limit: pages.limit,
      totalPages: count,
    });

  Object.assign(schemas, {
    LoginInput: obj(
      { destination: { ...en('HOME', 'ONBOARDING'), default: 'HOME' } },
      [],
    ),
    AcceptInput: obj({ token: { ...str(512, 43), writeOnly: true } }),
    OtpCode: obj({ code: { ...code, writeOnly: true } }),
    ChallengeCode: obj({
      challengeId: uuid,
      code: { ...code, writeOnly: true },
    }),
    ActivateInput: obj({ firstName: str(100), lastName: str(100) }),
    EmailProofInput: one(
      obj({ action: en('SEND') }),
      obj({ action: en('VERIFY'), code: { ...code, writeOnly: true } }),
    ),
    EmailProofView: one(
      obj({ state: en('SENT'), resendAfterSeconds: count }),
      obj({ state: en('VERIFIED') }),
    ),
    NavigationView: obj({ url }),
    ChallengeView: obj(challenge),
    EnrollmentView: obj({
      ...challenge,
      setupUri: { ...url, description: 'One-time otpauth URI' },
    }),
    FlowView: obj({
      step: en(
        'START',
        'PROVIDER_PENDING',
        'SET_PASSWORD',
        'SIGN_IN',
        'VERIFY_EMAIL',
        'VERIFY_PHONE',
        'ENROLL_TOTP',
        'VERIFY_TOTP',
        'ACTIVATE',
        'RECOVERY_ENROLLMENT',
        'RECOVERY_REQUIRED',
        'ACTIVATED',
      ),
      ...timestampAndCsrf,
    }),
    SessionView: obj({
      sessionId: uuid,
      userId: uuid,
      role,
      idleExpiresAt: date,
      absoluteExpiresAt: date,
      mfaExpiresAt: date,
      csrfToken: secret,
    }),
    ActivationView: obj({ userId: uuid, employeeNumber: big }),
    ReasonCommand: obj({ reason }),
    RoleCommand: obj({ reason, role }),
    AssignmentCommand: obj({ reason, warehouseId: nullable(uuid) }),
    CustomerSuspendInput: obj({
      reason,
      acknowledgeNoReactivation: { ...bool, enum: [true] },
    }),
    IssueInput: one(
      obj({ email, phone, role: en('ADMIN'), warehouseId: nullable(uuid) }, [
        'email',
        'phone',
        'role',
      ]),
      obj({
        email,
        phone,
        role: en('OPERATIONS', 'INVENTORY', 'FIELD_TEAM_LEADER'),
        warehouseId: uuid,
      }),
    ),
    InvitationView: obj({
      id: uuid,
      role,
      warehouseId: nullable(uuid),
      emailMasked: str(260),
      phoneMasked: str(40),
      expiresAt: date,
      state: en('OPEN', 'ACCEPTED', 'EXPIRED', 'REVOKED', 'ACTIVATED'),
      provisioning: work,
      delivery: { ...work, description: 'CONFIRMED means accepted by SMTP' },
      activatedUserId: nullable(uuid),
    }),
    CustomerView: obj(customerFields),
    StaffView: obj({
      ...customerFields,
      role,
      employeeNumber: big,
      warehouseId: nullable(uuid),
    }),
    LifecycleView: obj({ id: uuid, status, providerOperation: work }),
    PurposeInput: obj({ purpose }),
    ContactSearchInput: one(
      obj({ purpose, kind: en('EMAIL'), value: { ...email, writeOnly: true } }),
      obj({ purpose, kind: en('PHONE'), value: { ...phone, writeOnly: true } }),
    ),
    MaskedCustomerMatch: obj({
      id: uuid,
      firstName: str(100),
      lastName: str(100),
      status,
      maskedContact: str(260),
    }),
    ContactSearchView: obj({ items: arr(ref('MaskedCustomerMatch'), 1) }),
    ContactRevealView: obj({ id: uuid, email, phone: canonicalPhone }),
    AddressReadInput: obj({ ...pages, purpose }, ['purpose']),
    AdminAddressView: obj({
      id: uuid,
      label: str(50),
      addressLine: str(500),
      building: nullable(str(100)),
      floorNo: int(-10, 200),
      elevatorType: en('NONE', 'PASSENGER', 'FREIGHT'),
      propertyType: en(
        'APARTMENT',
        'HOUSE',
        'VILLA',
        'OFFICE',
        'WAREHOUSE',
        'SHOP',
        'OTHER',
      ),
      latitude: num(-90, 90),
      longitude: num(-180, 180),
      areaId: big,
      areaName: { type: 'string' },
      governorateId: id32,
      governorateName: { type: 'string' },
      isCovered: bool,
      createdAt: date,
      updatedAt: date,
    }),
    RoleView: obj({ id: id32, code: roleCode, name: { type: 'string' } }),
    PermissionView: obj({ id: id32, code: str(100), name: { type: 'string' } }),
    PermissionGrantView: obj({
      permissionId: id32,
      code: str(100),
      name: { type: 'string' },
      scope: en('ALL', 'OWN', 'WAREHOUSE', 'ASSIGNED', 'TEAM'),
    }),
    RolePermissionsView: obj({
      role: ref('RoleView'),
      permissions: arr(ref('PermissionGrantView')),
    }),
    AuditPurposeInput: obj({ purpose: auditPurpose }),
    AuditMetadata: obj({
      id: uuid,
      action: str(100),
      category: nullable(category),
      eventVersion: nullable(id32),
      actorType: actor,
      actorId: nullable(uuid),
      entityType: str(100),
      entityId: nullable(str(200)),
      requestId: nullable(str(100)),
      operationId: nullable(uuid),
      createdAt: date,
    }),
    AuditChange: obj(
      {
        field: en(
          'status',
          'role',
          'warehouseId',
          'isStaffAssignmentEligible',
          'name',
          'isActive',
          'isServiceable',
          'deliveryZoneId',
          'imageFileId',
          'changedFields',
          'proofKind',
          'searchKind',
          'matched',
          'resultCount',
          'workState',
          'outcome',
          'purpose',
          'recoveryMarkerId',
          'revokedCount',
        ),
        before: nullable(str(500)),
        after: nullable(str(500)),
      },
      ['field'],
    ),
    AuditDetails: obj({
      event: ref('AuditMetadata'),
      actorRef: nullable(str(200)),
      reasonCode: nullable(reason),
      purposeCode: nullable(
        en('CUSTOMER_SUPPORT', 'SECURITY_REVIEW', 'AUDIT_REVIEW'),
      ),
      changes: arr(ref('AuditChange')),
    }),
    RenameZoneInput: obj({ name: str(100) }),
    CreateWarehouseInput: {
      ...obj(
        {
          code: warehouseCode,
          name: str(150),
          addressLine: str(500),
          areaId: big,
          latitude: nullable(lat),
          longitude: nullable(lon),
        },
        ['code', 'name', 'addressLine', 'areaId'],
      ),
      description:
        'Omit both coordinates, supply both null, or supply both finite numbers.',
    },
    EditWarehouseInput: {
      ...obj({ name: str(150), addressLine: str(500) }, []),
      minProperties: 1,
    },
    EligibilityCommand: obj({ reason, isStaffAssignmentEligible: bool }),
    WarehouseView: obj({
      id: uuid,
      code: warehouseCode,
      name: str(150),
      addressLine: str(500),
      areaId: big,
      latitude: nullable(lat),
      longitude: nullable(lon),
      isActive: bool,
      isStaffAssignmentEligible: bool,
      createdAt: date,
      updatedAt: date,
    }),
    UploadMultipart: obj(
      {
        file: { type: 'string', format: 'binary' },
        mimeType: mime,
        sizeBytes: bytes,
        purpose: filePurpose,
        checksum: { type: 'string', pattern: '^[A-Fa-f0-9]{64}$' },
      },
      ['file', 'mimeType', 'sizeBytes', 'purpose'],
    ),
    Phase9FileView: obj(
      {
        id: uuid,
        status: en('PENDING', 'READY', 'REJECTED', 'DELETED'),
        mimeType: mime,
        sizeBytes: bytes,
        purpose: filePurpose,
        viewUrl: url,
        processing: en(
          'PENDING',
          'RETRY_SCHEDULED',
          'REVIEW_REQUIRED',
          'COMPLETE',
        ),
      },
      ['id', 'status', 'mimeType', 'sizeBytes', 'purpose'],
    ),
  });
  for (const name of [
    'CustomerView',
    'StaffView',
    'AdminAddressView',
    'PermissionView',
    'AuditMetadata',
    'WarehouseView',
  ]) {
    schemas[`${name}Page`] = pg(name);
  }

  Object.assign(o.components.securitySchemes, {
    staffSession: {
      type: 'apiKey',
      in: 'cookie',
      name: '__Host-staff_session',
    },
    staffFlow: { type: 'apiKey', in: 'cookie', name: '__Host-staff_flow' },
    staffCsrf: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' },
  });

  const security: Record<string, any> = {
    context: [{ staffFlow: [] }, {}],
    callback: [{ staffFlow: [] }],
    flow: [{ staffFlow: [], staffCsrf: [] }],
    read: [{ staffSession: [] }],
    write: [{ staffSession: [], staffCsrf: [] }],
    sharedRead: [{ bearer: [] }, { staffSession: [] }],
    sharedWrite: [{ bearer: [] }, { staffSession: [], staffCsrf: [] }],
    public: [],
  };
  const query = (values: Record<string, any>) =>
    Object.entries(values).map(([name, schema]) => ({
      name,
      in: 'query',
      required: false,
      schema,
    }));
  const hdr = (schema: any, description: string) => ({ schema, description });
  const response = (description: string, schema?: any) => ({
    description,
    headers: {
      'X-Request-Id': hdr(uuid, 'Server request correlation ID'),
      'Cache-Control': hdr(en('no-store'), 'Do not cache'),
    } as Record<string, any>,
    ...(schema ? { content: { 'application/json': { schema } } } : {}),
  });
  const errors: Record<number, string> = {
    400: 'Invalid input, proof or request context',
    401: 'Authentication required or invalid',
    403: 'Access denied, wrong workflow, missing CSRF or unmet verification',
    404: 'Resource not found within the authorized namespace',
    409: 'Conflict or consumed proof',
    413: 'Payload too large',
    415: 'Unsupported content type',
    422: 'Unprocessable content',
    429: 'Request limit exceeded',
    500: 'Request failed',
    502: 'Invalid upstream response',
    503: 'Required service temporarily unavailable',
  };
  const error = (n: number) => {
    const value = response(errors[n], ref('ErrorResponseDto'));
    if (n === 429 || n === 503)
      value.headers['Retry-After'] = hdr(count, 'Optional delay in seconds');
    return value;
  };
  const requestBody = (schema: any, type = 'application/json') => ({
    required: true,
    content: { [type]: { schema } },
  });
  const ik = (required: boolean) => ({
    name: 'Idempotency-Key',
    in: 'header',
    required,
    schema: keyPattern,
  });
  type Route = {
    method: string;
    path: string;
    id: string;
    auth: string;
    ok: number;
    output?: any;
    input?: string;
    q?: any[];
    key?: boolean;
    conflict?: boolean;
    loc?: boolean;
    cookie?: string;
    permission?: string;
    extra?: number[];
    note?: string;
  };
  function add(row: Route) {
    const path = `/v1${row.path}`;
    const params = [...row.path.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({
      name,
      in: 'path',
      required: true,
      schema: name === 'id' || name === 'roleId' ? id32 : uuid,
    }));
    const success = response(
      row.ok === 303
        ? 'Redirect to fixed Staff Portal route'
        : row.ok === 202
          ? 'Committed intent accepted'
          : row.ok === 201
            ? 'Resource created'
            : row.ok === 204
              ? 'No content'
              : 'Success',
      row.output,
    );
    if (row.loc)
      success.headers.Location = hdr(
        { type: 'string' },
        'Allowlisted redirect or owning resource URI',
      );
    if (row.cookie)
      success.headers['Set-Cookie'] = hdr({ type: 'string' }, row.cookie);
    const codes = [
      400,
      401,
      403,
      429,
      500,
      503,
      ...(params.length ? [404] : []),
      ...(row.conflict ? [409] : []),
      ...(row.input ? [413, 415] : []),
      ...(row.extra ?? []),
    ];
    const op = {
      operationId: row.id,
      summary: row.id.replace(/([a-z])([A-Z])/g, '$1 $2'),
      description:
        row.note ??
        'Authorization and resource rules are defined in the Phase 9 contract.',
      security: security[row.auth],
      ...(row.permission
        ? { 'x-permission': row.permission, 'x-role': 'ADMIN' }
        : {}),
      parameters: [...params, ...(row.q ?? []), ...(row.key ? [ik(true)] : [])],
      ...(row.input ? { requestBody: requestBody(ref(row.input)) } : {}),
      responses: {
        [row.ok]: success,
        ...Object.fromEntries([...new Set(codes)].map((n) => [n, error(n)])),
      },
    };
    o.paths[path] ??= {};
    o.paths[path][row.method] = op;
  }

  const f = (
    method: string,
    path: string,
    id: string,
    auth: string,
    ok: number,
    output?: string,
    input?: string,
    options: Partial<Route> = {},
  ) =>
    add({
      method,
      path,
      id,
      auth,
      ok,
      output: output && ref(output),
      input,
      ...options,
    });
  const a = (
    method: string,
    path: string,
    id: string,
    grant: string,
    ok: number,
    output?: string,
    input?: string,
    options: Partial<Route> = {},
  ) =>
    f(
      method,
      `/admin${path}`,
      id,
      method === 'get' ? 'read' : 'write',
      ok,
      output,
      input,
      { permission: `${grant} ALL`, ...options },
    );

  f(
    'get',
    '/staff-auth/context',
    'staffFlow',
    'context',
    200,
    'FlowView',
    undefined,
    {
      cookie:
        'May establish a preflow cookie; Secure; HttpOnly; SameSite=Lax; Path=/',
    },
  );
  f(
    'post',
    '/staff-auth/login',
    'staffLogin',
    'flow',
    200,
    'NavigationView',
    'LoginInput',
    {
      extra: [502],
      note: 'Browser navigates to the returned allowlisted Auth0 URL.',
    },
  );
  f(
    'get',
    '/staff-auth/callback',
    'staffCallback',
    'callback',
    303,
    undefined,
    undefined,
    {
      q: [
        { name: 'state', in: 'query', required: true, schema: str(256) },
        ...query({ code: str(4096), error: str(100) }),
      ],
      loc: true,
      extra: [502],
      cookie:
        'Rotates a restricted flow cookie; Secure; HttpOnly; SameSite=Lax; Path=/',
      note: 'Supply state and exactly one of code or error; browser and redirect state must match.',
    },
  );
  f(
    'post',
    '/staff-auth/totp/enrollment',
    'startTotpEnrollment',
    'flow',
    200,
    'EnrollmentView',
    undefined,
    { conflict: true },
  );
  f(
    'post',
    '/staff-auth/totp/enrollment/confirm',
    'confirmTotpEnrollment',
    'flow',
    200,
    'FlowView',
    'ChallengeCode',
    { conflict: true },
  );
  f(
    'post',
    '/staff-auth/totp/challenge',
    'staffTotpChallenge',
    'flow',
    200,
    'ChallengeView',
    undefined,
    { conflict: true },
  );
  f(
    'post',
    '/staff-auth/totp/verify',
    'verifyStaffTotp',
    'flow',
    200,
    'SessionView',
    'ChallengeCode',
    {
      conflict: true,
      cookie:
        'Issues Staff session and expires flow cookie; separate Set-Cookie fields',
    },
  );
  f(
    'get',
    '/staff-auth/session',
    'getStaffSession',
    'read',
    200,
    'SessionView',
  );
  f(
    'post',
    '/staff-auth/session/continue',
    'continueStaffSession',
    'write',
    200,
    'SessionView',
  );
  f(
    'delete',
    '/staff-auth/session',
    'logoutStaff',
    'write',
    204,
    undefined,
    undefined,
    { cookie: 'Expires the Staff session cookie' },
  );

  f(
    'post',
    '/staff-onboarding/accept',
    'acceptStaffInvitation',
    'flow',
    200,
    'FlowView',
    'AcceptInput',
    {
      conflict: true,
      cookie: 'May rotate the browser flow cookie on acceptance',
    },
  );
  f(
    'post',
    '/staff-onboarding/password',
    'startStaffPassword',
    'flow',
    200,
    'NavigationView',
    undefined,
    { conflict: true, extra: [502] },
  );
  f(
    'post',
    '/staff-onboarding/email/proof',
    'staffEmailProof',
    'flow',
    200,
    'EmailProofView',
    'EmailProofInput',
    { conflict: true },
  );
  f(
    'post',
    '/staff-onboarding/phone/send-otp',
    'sendStaffPhoneOtp',
    'flow',
    200,
    'OtpSendView',
    undefined,
    { conflict: true, extra: [502] },
  );
  f(
    'post',
    '/staff-onboarding/phone/verify-otp',
    'verifyStaffPhoneOtp',
    'flow',
    200,
    'FlowView',
    'OtpCode',
    { conflict: true },
  );
  f(
    'post',
    '/staff-onboarding/activate',
    'activateStaff',
    'flow',
    201,
    'ActivationView',
    'ActivateInput',
    { conflict: true, key: true },
  );

  a(
    'get',
    '/staff',
    'listStaff',
    'users.read',
    200,
    'StaffViewPage',
    undefined,
    { q: query({ ...directory, role, warehouseId: uuid }) },
  );
  a('get', '/staff/{userId}', 'getStaff', 'users.read', 200, 'StaffView');
  a(
    'patch',
    '/staff/{userId}/role',
    'changeStaffRole',
    'staff.role.update',
    200,
    'StaffView',
    'RoleCommand',
    { key: true, conflict: true },
  );
  a(
    'patch',
    '/staff/{userId}/warehouse',
    'assignStaffWarehouse',
    'staff.warehouse.update',
    200,
    'StaffView',
    'AssignmentCommand',
    { key: true, conflict: true },
  );
  a(
    'post',
    '/staff-invitations',
    'issueStaffInvitation',
    'staff.create',
    201,
    'InvitationView',
    'IssueInput',
    { key: true, conflict: true, loc: true },
  );
  a(
    'get',
    '/staff-invitations/{invitationId}',
    'getStaffInvitation',
    'staff.create',
    200,
    'InvitationView',
  );
  a(
    'post',
    '/staff-invitations/{invitationId}/revoke',
    'revokeStaffInvitation',
    'staff.create',
    200,
    'InvitationView',
    'ReasonCommand',
    { key: true, conflict: true },
  );
  a(
    'post',
    '/staff-invitations/{invitationId}/reissue',
    'reissueStaffInvitation',
    'staff.create',
    200,
    'InvitationView',
    'ReasonCommand',
    { key: true, conflict: true },
  );

  a(
    'post',
    '/staff/{userId}/suspend',
    'suspendStaff',
    'users.status.update',
    200,
    'LifecycleView',
    'ReasonCommand',
    { key: true, conflict: true },
  );
  a(
    'post',
    '/staff/{userId}/reactivate',
    'reactivateStaff',
    'users.status.update',
    202,
    'LifecycleView',
    'ReasonCommand',
    { key: true, conflict: true, loc: true },
  );
  a(
    'post',
    '/staff/{userId}/deactivate',
    'deactivateStaff',
    'users.status.update',
    200,
    'LifecycleView',
    'ReasonCommand',
    { key: true, conflict: true },
  );
  a(
    'get',
    '/customers',
    'listCustomers',
    'users.read',
    200,
    'CustomerViewPage',
    undefined,
    { q: query(directory) },
  );
  a(
    'get',
    '/customers/{userId}',
    'getCustomer',
    'users.read',
    200,
    'CustomerView',
  );
  a(
    'post',
    '/customers/contact-search',
    'searchCustomerContact',
    'customers.contacts.search',
    200,
    'ContactSearchView',
    'ContactSearchInput',
    { conflict: true },
  );
  a(
    'post',
    '/customers/{userId}/contact-reveal',
    'revealCustomerContact',
    'customers.contacts.reveal',
    200,
    'ContactRevealView',
    'PurposeInput',
  );
  a(
    'post',
    '/customers/{userId}/addresses/read',
    'readCustomerAddresses',
    'customers.addresses.read',
    200,
    'AdminAddressViewPage',
    'AddressReadInput',
  );
  a(
    'post',
    '/customers/{userId}/suspend',
    'suspendCustomer',
    'users.status.update',
    200,
    'LifecycleView',
    'CustomerSuspendInput',
    { key: true, conflict: true },
  );
  a(
    'post',
    '/customers/{userId}/deactivate',
    'deactivateCustomer',
    'users.status.update',
    200,
    'LifecycleView',
    'ReasonCommand',
    { key: true, conflict: true },
  );

  a(
    'get',
    '/audit-events',
    'listAuditEvents',
    'audit.read',
    200,
    'AuditMetadataPage',
    undefined,
    {
      q: query({
        ...pages,
        category,
        action: str(100),
        entityType: str(100),
        entityId: str(200),
        actorId: uuid,
        from: date,
        to: date,
      }),
    },
  );
  a(
    'post',
    '/audit-events/{eventId}/details',
    'readAuditDetails',
    'audit.details.read',
    200,
    'AuditDetails',
    'AuditPurposeInput',
  );
  a(
    'patch',
    '/delivery-zones/{id}/name',
    'renameDeliveryZone',
    'delivery_zones.update',
    200,
    'AdminDeliveryZoneView',
    'RenameZoneInput',
    { key: true, conflict: true },
  );
  a(
    'get',
    '/warehouses',
    'listWarehouses',
    'warehouses.read',
    200,
    'WarehouseViewPage',
    undefined,
    {
      q: query({
        ...pages,
        areaId: big,
        isActive: bool,
        isStaffAssignmentEligible: bool,
      }),
    },
  );
  a(
    'get',
    '/warehouses/{warehouseId}',
    'getWarehouse',
    'warehouses.read',
    200,
    'WarehouseView',
  );
  a(
    'post',
    '/warehouses',
    'createWarehouse',
    'warehouses.create',
    201,
    'WarehouseView',
    'CreateWarehouseInput',
    { key: true, conflict: true, loc: true, extra: [404] },
  );
  a(
    'patch',
    '/warehouses/{warehouseId}',
    'editWarehouse',
    'warehouses.update',
    200,
    'WarehouseView',
    'EditWarehouseInput',
    { key: true, conflict: true },
  );
  a(
    'patch',
    '/warehouses/{warehouseId}/assignment-eligibility',
    'setWarehouseEligibility',
    'warehouses.update',
    200,
    'WarehouseView',
    'EligibilityCommand',
    { key: true, conflict: true },
  );
  a(
    'get',
    '/roles',
    'RolesController_findAll_v1',
    'roles.read',
    200,
    undefined,
    undefined,
    { output: arr(ref('RoleView'), 5) },
  );
  a(
    'get',
    '/permissions',
    'PermissionsController_findAll_v1',
    'permissions.read',
    200,
    'PermissionViewPage',
    undefined,
    {
      q: query({
        page: { ...count, minimum: 1, default: 1 },
        limit: pages.limit,
        search: str(100, 0),
      }),
    },
  );
  a(
    'get',
    '/roles/{roleId}/permissions',
    'RolesController_getRolePermissions_v1',
    'roles.permissions.read',
    200,
    'RolePermissionsView',
  );

  function extend(
    method: string,
    path: string,
    auth: string,
    grant: string | undefined,
    note: string,
    addErrors: number[] = [],
  ) {
    const op = o.paths[`/v1${path}`][method];
    op.security = security[auth];
    op.description = [op.description, note].filter(Boolean).join('\n\n');
    if (grant) op['x-permission'] = grant;
    if (path.startsWith('/admin/')) op['x-role'] = 'ADMIN';
    for (const n of addErrors) op.responses[n] ??= error(n);
    for (const [n, r] of Object.entries(op.responses) as [string, any][]) {
      r.headers = { ...r.headers, ...response('unused').headers };
      if (+n >= 400) {
        r.content ??= {};
        r.content['application/json'] ??= { schema: ref('ErrorResponseDto') };
      }
    }
    return op;
  }
  const existingAdmin = [
    ['get', '/governorates', 'governorates.read'],
    ['patch', '/governorates/{id}/status', 'governorates.update'],
    ['get', '/delivery-zones', 'delivery_zones.read'],
    ['post', '/delivery-zones', 'delivery_zones.create'],
    ['patch', '/delivery-zones/{id}/status', 'delivery_zones.update'],
    ['get', '/areas', 'areas.read'],
    ['patch', '/areas/delivery-zone', 'areas.update'],
    ['get', '/services', 'catalog.services.read'],
    ['patch', '/services/{serviceId}', 'catalog.services.update'],
    ['get', '/service-components', 'catalog.components.read'],
    ['patch', '/service-components/{componentId}', 'catalog.components.update'],
    ['get', '/packages', 'catalog.packages.read'],
    ['patch', '/packages/{packageId}', 'catalog.packages.update'],
    ['post', '/files/uploads', 'files.upload'],
    ['post', '/files/{fileId}/finalize', 'files.finalize'],
    ['get', '/files/{fileId}', 'files.read'],
    ['delete', '/files/{fileId}', 'files.delete'],
  ];
  for (const [method, path, grant] of existingAdmin) {
    const op = extend(
      method,
      `/admin${path}`,
      method === 'get' ? 'read' : 'write',
      `${grant} ALL`,
      'Admitted Staff Admin; existing request and success status are retained.',
      [401, 403, 429, 500, 503, ...(method !== 'get' ? [400] : [])],
    );
    if (path.includes('{id}'))
      op.parameters.find((p: any) => p.in === 'path').schema = id32;
    if (path.includes('{fileId}'))
      op.parameters.find((p: any) => p.in === 'path').schema = uuid;
    if (path === '/service-components/{componentId}') {
      op.description =
        'Edits permitted display fields after approved grant and Audit release gates.';
    }
    if (path === '/files/uploads') {
      op.parameters.push(ik(false));
      op.requestBody = requestBody(
        ref('UploadMultipart'),
        'multipart/form-data',
      );
      for (const n of [409, 413, 415, 422]) op.responses[n] = error(n);
    }
    if (path.includes('{fileId}')) {
      op.responses[404] ??= error(404);
      if (method !== 'delete') {
        op.responses[200].content['application/json'].schema =
          ref('Phase9FileView');
        op.description +=
          ' The processing field describes pending/review. Only a verified original has a link.';
      }
      if (method !== 'get') op.responses[409] ??= error(409);
    }
  }
  for (const [method, path, grant] of [
    ['get', '/me', 'account.read OWN'],
    ['patch', '/me', 'account.update OWN'],
    ['get', '/me/permissions', 'account.permissions.read OWN'],
  ])
    extend(
      method,
      path,
      method === 'get' ? 'sharedRead' : 'sharedWrite',
      grant,
      'Accept exactly one credential mechanism. Staff must be fully admitted.',
      [429, 500, 503],
    );
  for (const path of [
    '/services',
    '/services/{serviceId}',
    '/services/{serviceId}/packages',
    '/packages/{packageId}',
  ]) {
    extend(
      'get',
      path,
      'public',
      undefined,
      'The optional imageUrl is present only when its exact original has trusted evidence.',
      [],
    );
  }
  return o;
}
