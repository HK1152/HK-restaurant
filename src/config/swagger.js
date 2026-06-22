'use strict';

const fs = require('fs');
const path = require('path');
const listEndpoints = require('express-list-endpoints');
const joiToSwagger = require('joi-to-swagger');

const DEFAULT_API_VERSION = process.env.API_VERSION || 'v1';
const APP_FILE_PATH = path.join(__dirname, '..', 'app.js');
const VALIDATE_MIDDLEWARE_PATH = path.join(__dirname, '..', 'middleware', 'validate.middleware.js');
const API_PREFIX = `/api/${DEFAULT_API_VERSION}`;

const MANUAL_SCHEMA_MAP = {
  '/bookings': {
    post: {
      vehicleId: 'string (uuid)',
      workshopId: 'string (uuid)',
      serviceType: 'string (emergency|pickup|self)',
      services: 'array of {serviceId|workshopServiceId, quantity}',
      issueDescription: 'string',
      issueImages: 'array of uris',
      pickupAddress: 'string',
      pickupLatitude: 'number',
      pickupLongitude: 'number',
      scheduledAt: 'date (ISO 8601)',
      couponCode: 'string',
      notes: 'string',
    },
  },
  '/auth/send-otp': {
    post: {
      mobile: 'string (10-digit Indian number)',
      purpose: 'string (login|register|vendor_reg|vendor_login)',
    },
  },
  '/auth/verify-otp': {
    post: {
      mobile: 'string (10-digit Indian number)',
      otp: 'string (OTP digits)',
      purpose: 'string',
      name: 'string (optional, first-time users)',
      gender: 'string (optional, first-time users)',
      email: 'string (optional, first-time users)',
    },
  },
  '/auth/google': {
    post: {
      idToken: 'string (Google ID token)',
    },
  },
  '/auth/resend-otp': {
    post: {
      mobile: 'string (10-digit Indian number)',
      purpose: 'string',
    },
  },
  '/user/profile': {
    put: {
      profilePhoto: 'file (binary)',
      name: 'string',
      gender: 'string',
      email: 'string',
    },
  },
  '/user/locations': {
    post: {
      label: 'string',
      address_line: 'string',
      city: 'string',
      state: 'string',
      pincode: 'string',
      phone: 'string',
      latitude: 'number',
      longitude: 'number',
      type: 'string (auto|manual)',
      is_default: 'boolean',
    },
  },
  '/vehicles': {
    post: {
      vehicleType: 'string',
      brand: 'string',
      model: 'string',
      year: 'number',
      registrationNumber: 'string',
      color: 'string',
    },
  },
  '/vendor/register': {
    post: {
      workshopName: 'string',
      ownerName: 'string',
      email: 'string',
      mobile: 'string',
      address: 'string',
      city: 'string',
      state: 'string',
      pincode: 'string',
    },
  },
  '/payments/initiate': {
    post: {
      bookingId: 'string (uuid)',
      amount: 'number',
      currency: 'string (INR)',
    },
  },
  '/payments/verify': {
    post: {
      razorpay_payment_id: 'string',
      razorpay_order_id: 'string',
      razorpay_signature: 'string',
    },
  },
};

const getManualSchema = (path, method) => {
  const normalized = path.replace(/^\/api\/v\d+/, '').replace(/\/$/, '');
  const entry = MANUAL_SCHEMA_MAP[normalized];
  if (!entry) return null;
  return entry[method] || null;
};

const toOpenApiPath = (value) => {
  const normalized = String(value || '').replace(/:([A-Za-z0-9_]+)/g, '{$1}').replace(/\/$/, '');
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
};

const normalizeDisplayName = (value) => String(value || '')
  .replace(/[-_]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .replace(/^./, (char) => char.toUpperCase());

const buildSummary = (method, pathValue) => {
  const cleaned = String(pathValue || '')
    .replace(/^\/api\/v\d+\/?/, '')
    .replace(/^\/+/, '')
    .replace(/\/$/, '')
    .replace(/:([A-Za-z0-9_]+)/g, '{$1}');
  return `${method.toUpperCase()} ${cleaned || 'root'}`.trim();
};

const buildOperationId = (method, openApiPath) => {
  return `${method}_${openApiPath.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`;
};

const buildPathParameters = (pathValue) => {
  const matches = String(pathValue || '').match(/:([A-Za-z0-9_]+)/g) || [];
  return matches.map((match) => ({
    name: match.slice(1),
    in: 'path',
    required: true,
    schema: { type: 'string' },
  }));
};

const normalizeFieldName = (raw) => {
  const name = String(raw || '')
    .trim()
    .replace(/^\.\.\./, '')
    .split(':')[0]
    .split('=')[0]
    .trim();
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : null;
};

const addDestructuredFields = (sourceCode, bucket, targetSet) => {
  const regex = new RegExp(`(?:const|let|var)\\s*\\{([^}]+)\\}\\s*=\\s*req\\.${bucket}`, 'g');
  for (const match of sourceCode.matchAll(regex)) {
    const parts = String(match[1] || '').split(',');
    for (const part of parts) {
      const field = normalizeFieldName(part);
      if (field) targetSet.add(field);
    }
  }
};

const inferInputsFromRouteStack = (routeStack) => {
  const body = new Set();
  const query = new Set();
  let hasFileUpload = false;
  let hasBodyReference = false;
  let hasQueryReference = false;

  for (const routeLayer of routeStack || []) {
    const handler = routeLayer && routeLayer.handle;
    if (typeof handler !== 'function') continue;
    const sourceCode = Function.prototype.toString.call(handler);

    for (const match of sourceCode.matchAll(/req\.body\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      body.add(match[1]);
    }
    for (const match of sourceCode.matchAll(/req\.query\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      query.add(match[1]);
    }

    addDestructuredFields(sourceCode, 'body', body);
    addDestructuredFields(sourceCode, 'query', query);

    if (/req\.body\b/.test(sourceCode)) hasBodyReference = true;
    if (/req\.query\b/.test(sourceCode)) hasQueryReference = true;
    if (/req\.(file|files)\b/.test(sourceCode)) hasFileUpload = true;
  }

  return {
    body: Array.from(body).sort(),
    query: Array.from(query).sort(),
    hasFileUpload,
    hasBodyReference,
    hasQueryReference,
  };
};

const convertJoiSchema = (schema) => {
  if (!schema) return null;
  try {
    const converted = joiToSwagger(schema);
    return converted.swagger || null;
  } catch {
    return null;
  }
};

const schemaToQueryParameters = (schema) => {
  const swaggerSchema = convertJoiSchema(schema);
  if (!swaggerSchema) return [];
  if (swaggerSchema.type !== 'object' || !swaggerSchema.properties) {
    return [
      {
        name: 'query',
        in: 'query',
        required: false,
        schema: swaggerSchema,
      },
    ];
  }

  const required = new Set(Array.isArray(swaggerSchema.required) ? swaggerSchema.required : []);
  return Object.entries(swaggerSchema.properties).map(([name, propertySchema]) => ({
    name,
    in: 'query',
    required: required.has(name),
    schema: propertySchema,
  }));
};

const buildRequestBody = (schema, method, pathValue, location) => {
  if (method === 'get' || method === 'delete') return undefined;
  if (!schema) return undefined;

  const bodySchema = convertJoiSchema(schema);
  if (!bodySchema) return undefined;
  const contentType = /upload|image|photo|media/i.test(pathValue) ? 'multipart/form-data' : 'application/json';

  if (location === 'query') return undefined;

  return {
    required: true,
    content: {
      [contentType]: { schema: bodySchema },
    },
  };
};

const buildInferredRequestBody = (fields, method, pathValue, hasFileUpload, hasBodyReference) => {
  if (method === 'get' || method === 'delete') return undefined;
  if (!Array.isArray(fields) || fields.length === 0) {
    if (!hasFileUpload && !hasBodyReference) return undefined;
    return {
      required: false,
      content: {
        [(hasFileUpload || /upload|image|photo|media/i.test(pathValue)) ? 'multipart/form-data' : 'application/json']: {
          schema: {
            type: 'object',
            properties: {
              ...(hasFileUpload ? { file: { type: 'string', format: 'binary' } } : {}),
              payload: {
                type: 'object',
                additionalProperties: true,
                description: 'Request payload object',
              },
            },
          },
        },
      },
    };
  }

  const properties = {};
  for (const field of fields) properties[field] = { type: 'string' };
  const contentType = hasFileUpload || /upload|image|photo|media/i.test(pathValue)
    ? 'multipart/form-data'
    : 'application/json';

  return {
    required: false,
    content: {
      [contentType]: {
        schema: {
          type: 'object',
          properties,
          additionalProperties: true,
        },
      },
    },
  };
};

const buildManualRequestBody = (manualFields, method, pathValue) => {
  if (method === 'get' || method === 'delete') return undefined;
  if (!manualFields) return undefined;

  const properties = {};
  for (const [name, desc] of Object.entries(manualFields)) {
    properties[name] = {
      type: 'string',
      description: desc,
    };
  }

  const contentType = /upload|image|photo|media/i.test(pathValue) ? 'multipart/form-data' : 'application/json';

  return {
    required: false,
    content: {
      [contentType]: {
        schema: {
          type: 'object',
          properties,
          additionalProperties: true,
        },
      },
    },
  };
};

const buildResponses = () => ({
  200: {
    description: 'Successful response',
    content: {
      'application/json': {
        schema: {
          oneOf: [
            { $ref: '#/components/schemas/ApiSuccessResponse' },
            { $ref: '#/components/schemas/ApiErrorResponse' },
          ],
        },
      },
    },
  },
  400: { $ref: '#/components/responses/BadRequest' },
  401: { $ref: '#/components/responses/Unauthorized' },
  403: { $ref: '#/components/responses/Forbidden' },
  404: { $ref: '#/components/responses/NotFound' },
  500: { $ref: '#/components/responses/InternalServerError' },
});

const resolveAppPrefix = (expression) => {
  const trimmed = String(expression || '').trim();
  if (!trimmed) return '';

  const unwrapped = trimmed.replace(/^`|`$/g, '').replace(/^['"]|['"]$/g, '');
  return unwrapped.replace(/\$\{API\}/g, API_PREFIX);
};

const resolveModulePath = (appSource, variableName) => {
  const match = appSource.match(new RegExp(`const\\s+${variableName}\\s*=\\s*require\\('([^']+)'\\);`));
  return match ? match[1] : null;
};

const getMountedRouteModules = () => {
  const source = fs.readFileSync(APP_FILE_PATH, 'utf8');
  const mounts = [];

  for (const match of source.matchAll(/app\.use\(\s*([^,]+?)\s*,\s*(?:require\('([^']+)'\)|([A-Za-z0-9_]+))\s*\)/g)) {
    const prefixExpression = match[1];
    const inlineModulePath = match[2];
    const variableName = match[3];
    const modulePath = inlineModulePath || resolveModulePath(source, variableName);
    if (!modulePath) continue;

    mounts.push({
      prefix: resolveAppPrefix(prefixExpression),
      modulePath,
    });
  }

  return mounts;
};

const loadRouterWithValidationCapture = (moduleAbsolutePath) => {
  const validateResolvedPath = require.resolve(VALIDATE_MIDDLEWARE_PATH);
  const originalCacheEntry = require.cache[validateResolvedPath];
  const originalModuleEntry = require.cache[moduleAbsolutePath];

  const stubValidate = (schema, location = 'body') => {
    const middleware = (req, res, next) => next();
    middleware.__swaggerValidation = { schema, location };
    return middleware;
  };

  require.cache[validateResolvedPath] = {
    id: validateResolvedPath,
    filename: validateResolvedPath,
    loaded: true,
    exports: { validate: stubValidate },
  };

  delete require.cache[moduleAbsolutePath];
  const router = require(moduleAbsolutePath);

  if (originalCacheEntry) {
    require.cache[validateResolvedPath] = originalCacheEntry;
  } else {
    delete require.cache[validateResolvedPath];
  }

  if (originalModuleEntry) {
    require.cache[moduleAbsolutePath] = originalModuleEntry;
  } else {
    delete require.cache[moduleAbsolutePath];
  }

  return router;
};

const extractMountPathFromRegexp = (regexp) => {
  const source = regexp && regexp.source ? regexp.source : String(regexp || '');
  if (source === '^\\/?(?=\\/|$)') return '';

  const match = source.match(/^\^\\\/([A-Za-z0-9_-]+)/);
  if (match) {
    return `/${match[1]}`;
  }

  const oldMatch = source.match(/^\^\\\/(.+?)\\\/?\(\?=\\\/(\|\$)\)$/);
  if (!oldMatch) {
    const simpleMatch = source.match(/^\^\\\/(.+?)\\\/?\(\?=\\\/(?:\|\$)\)$/);
    if (!simpleMatch) return '';
    return `/${simpleMatch[1].replace(/\\\//g, '/').replace(/\\\\/g, '\\')}`;
  }

  return `/${oldMatch[1].replace(/\\\//g, '/').replace(/\\\\/g, '\\')}`;
};

const collectRouteDefinitions = (router, prefix = '') => {
  const definitions = [];

  for (const layer of router.stack || []) {
    if (layer.route) {
      const routePath = Array.isArray(layer.route.path) ? layer.route.path[0] : layer.route.path;
      const stack = layer.route.stack || [];
      const validationLayer = stack.find((routeLayer) => routeLayer.handle && routeLayer.handle.__swaggerValidation);
      const inferred = inferInputsFromRouteStack(stack);
      
      // Detect if route requires authentication by checking middleware name
      const hasAuthMiddleware = stack.some((routeLayer) => {
        const funcStr = Function.prototype.toString.call(routeLayer.handle);
        return funcStr.includes('authenticate') || funcStr.includes('Authorization token');
      });
      
      definitions.push({
        path: `${prefix}${routePath}`,
        methods: Object.keys(layer.route.methods || {}),
        validation: validationLayer ? validationLayer.handle.__swaggerValidation : null,
        inferred,
        requiresAuth: hasAuthMiddleware,
      });
      continue;
    }

    if (layer.name === 'router' && layer.handle && Array.isArray(layer.handle.stack)) {
      const mountPath = extractMountPathFromRegexp(layer.regexp);
      definitions.push(...collectRouteDefinitions(layer.handle, `${prefix}${mountPath}`));
    }
  }

  return definitions;
};

const buildDocumentationRoutes = () => {
  const mounts = getMountedRouteModules();
  const routes = [];

  for (const mount of mounts) {
    const moduleAbsolutePath = path.resolve(path.dirname(APP_FILE_PATH), mount.modulePath);
    const router = loadRouterWithValidationCapture(moduleAbsolutePath);
    const routeDefinitions = collectRouteDefinitions(router, mount.prefix);

    for (const definition of routeDefinitions) {
      const openApiPath = toOpenApiPath(definition.path);
      for (const method of definition.methods) {
        if (!['get', 'post', 'put', 'patch', 'delete'].includes(String(method || '').toLowerCase())) continue;
        routes.push({
          path: definition.path,
          openApiPath,
          method: String(method || '').toLowerCase(),
          validation: definition.validation,
          inferred: definition.inferred || {
            body: [],
            query: [],
            hasFileUpload: false,
            hasBodyReference: false,
            hasQueryReference: false,
          },
          requiresAuth: definition.requiresAuth || false,
        });
      }
    }
  }

  return routes;
};

const buildOpenApiSpec = () => {
  const routes = buildDocumentationRoutes();
  const paths = {};
  const tags = new Map();

  for (const route of routes) {
    const tagName = String(route.path || '')
      .replace(/^\/api\/v\d+\/?/, '')
      .replace(/^\/+/, '')
      .split('/')[0] || 'system';

    tags.set(tagName, normalizeDisplayName(tagName));

    if (!paths[route.openApiPath]) paths[route.openApiPath] = {};

    const queryValidation = route.validation && route.validation.location === 'query' ? route.validation.schema : null;
    const bodyValidation = route.validation && route.validation.location !== 'query' ? route.validation.schema : null;
    const method = route.method;

    const parameters = [
      ...buildPathParameters(route.path),
      ...(queryValidation
        ? schemaToQueryParameters(queryValidation)
        : [
            ...((route.inferred && route.inferred.query) || []).map((name) => ({
              name,
              in: 'query',
              required: false,
              schema: { type: 'string' },
            })),
            ...((route.inferred && route.inferred.hasQueryReference && (!route.inferred.query || route.inferred.query.length === 0))
              ? [{
                  name: 'query',
                  in: 'query',
                  required: false,
                  schema: { type: 'string' },
                }]
              : []),
          ]),
    ];

    const operation = {
      tags: [tagName],
      summary: buildSummary(method, route.path),
      operationId: buildOperationId(method, route.openApiPath),
      parameters,
      responses: buildResponses(),
    };

    // Add security requirement for protected routes
    if (route.requiresAuth) {
      operation.security = [{ bearerAuth: [] }];
    }

    const manualSchema = getManualSchema(route.path, method);
    const requestBody = buildRequestBody(bodyValidation, method, route.path, route.validation ? route.validation.location : null)
      || buildManualRequestBody(manualSchema, method, route.path)
      || buildInferredRequestBody(
        route.inferred ? route.inferred.body : [],
        method,
        route.path,
        route.inferred ? route.inferred.hasFileUpload : false,
        route.inferred ? route.inferred.hasBodyReference : false
      );
    if (requestBody) operation.requestBody = requestBody;

    paths[route.openApiPath][method] = operation;
  }

  return {
    openapi: '3.0.3',
    info: {
      title: 'Motnic API',
      version: DEFAULT_API_VERSION,
      description: 'Auto-generated API reference for the Motnic backend.',
    },
    servers: [
      {
        url: '/',
        description: 'Current server',
      },
    ],
    security: [
      {
        bearerAuth: [],
      },
    ],
    tags: Array.from(tags.entries()).map(([name, description]) => ({ name, description })),
    paths,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
      schemas: {
        ApiSuccessResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            message: { type: 'string', example: 'Success' },
            data: {},
            timestamp: { type: 'string', format: 'date-time' },
          },
          required: ['success', 'message', 'data', 'timestamp'],
          additionalProperties: true,
        },
        ApiErrorResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            message: { type: 'string', example: 'Validation failed' },
            error: { type: 'string', nullable: true },
            details: { type: 'object', nullable: true },
            timestamp: { type: 'string', format: 'date-time' },
          },
          required: ['success', 'message', 'timestamp'],
          additionalProperties: true,
        },
      },
      responses: {
        BadRequest: {
          description: 'Bad request',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ApiErrorResponse' },
            },
          },
        },
        Unauthorized: {
          description: 'Authentication required',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ApiErrorResponse' },
            },
          },
        },
        Forbidden: {
          description: 'Forbidden',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ApiErrorResponse' },
            },
          },
        },
        NotFound: {
          description: 'Resource not found',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ApiErrorResponse' },
            },
          },
        },
        InternalServerError: {
          description: 'Internal server error',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ApiErrorResponse' },
            },
          },
        },
      },
    },
  };
};

module.exports = {
  buildOpenApiSpec,
};