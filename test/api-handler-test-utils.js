const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function createMockResponse() {
  return {
    body: null,
    ended: false,
    headers: {},
    statusCode: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    end(body) {
      this.body = body ?? this.body;
      this.ended = true;
      return this;
    },
  };
}

function createMockRequest(overrides = {}) {
  return {
    method: 'GET',
    url: '/api/test',
    headers: { host: 'localhost:3000' },
    socket: { remoteAddress: '127.0.0.1' },
    body: undefined,
    ...overrides,
  };
}

function clearApiRequireCache(relativePaths) {
  relativePaths.forEach((relativePath) => {
    const absolutePath = path.join(root, relativePath);
    try {
      delete require.cache[require.resolve(absolutePath)];
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') {
        throw error;
      }
    }
  });
}

async function withMockedModules(mocks, callback) {
  const originalLoad = Module._load;
  Module._load = function mockedLoad(request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) {
      return mocks[request];
    }
    return originalLoad.apply(this, arguments);
  };

  try {
    return await callback();
  } finally {
    Module._load = originalLoad;
  }
}

async function withEnv(env, callback) {
  const previous = {};
  Object.keys(env).forEach((key) => {
    previous[key] = process.env[key];
    process.env[key] = env[key];
  });

  try {
    return await callback();
  } finally {
    Object.keys(env).forEach((key) => {
      if (previous[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous[key];
      }
    });
  }
}

function requireFreshApi(relativePath) {
  clearApiRequireCache([relativePath, 'api/_security.js', 'api/_helpers.js']);
  return require(path.join(root, relativePath));
}

function createSupabaseMock(options = {}) {
  const calls = options.calls || [];
  const handlers = options.handlers || {};
  const authUser = options.authUser;
  const authError = options.authError || null;

  function resolveQuery(query) {
    const keyParts = [
      `${query.table}:${query.action}:${query.terminal}`,
      `${query.table}:${query.terminal}`,
      `${query.table}:${query.action}`,
      query.table,
    ];
    const handlerKey = keyParts.find((key) => handlers[key]);

    if (!handlerKey) {
      return { data: null, error: null, count: null };
    }

    return handlers[handlerKey](query);
  }

  function createBuilder(table) {
    const query = {
      table,
      action: 'select',
      terminal: 'then',
      payload: undefined,
      filters: [],
      selectArgs: [],
    };

    const builder = {
      select(...args) {
        query.action = 'select';
        query.selectArgs = args;
        calls.push({ type: 'select', table, args });
        return builder;
      },
      update(payload) {
        query.action = 'update';
        query.payload = payload;
        calls.push({ type: 'update', table, payload });
        return builder;
      },
      insert(payload) {
        query.action = 'insert';
        query.payload = payload;
        calls.push({ type: 'insert', table, payload });
        return builder;
      },
      upsert(payload, options) {
        query.action = 'upsert';
        query.payload = payload;
        query.options = options;
        calls.push({ type: 'upsert', table, payload, options });
        return builder;
      },
      eq(column, value) {
        query.filters.push({ column, value });
        calls.push({ type: 'eq', table, column, value });
        return builder;
      },
      gte(column, value) {
        query.filters.push({ column, operator: 'gte', value });
        calls.push({ type: 'gte', table, column, value });
        return builder;
      },
      lte(column, value) {
        query.filters.push({ column, operator: 'lte', value });
        calls.push({ type: 'lte', table, column, value });
        return builder;
      },
      ilike(column, value) {
        query.filters.push({ column, operator: 'ilike', value });
        calls.push({ type: 'ilike', table, column, value });
        return builder;
      },
      order(column, options) {
        query.order = { column, options };
        calls.push({ type: 'order', table, column, options });
        return builder;
      },
      range(from, to) {
        query.range = { from, to };
        calls.push({ type: 'range', table, from, to });
        return builder;
      },
      single() {
        query.terminal = 'single';
        calls.push({ type: 'single', table });
        return Promise.resolve(resolveQuery(query));
      },
      maybeSingle() {
        query.terminal = 'maybeSingle';
        calls.push({ type: 'maybeSingle', table });
        return Promise.resolve(resolveQuery(query));
      },
      then(resolve, reject) {
        query.terminal = 'then';
        return Promise.resolve(resolveQuery(query)).then(resolve, reject);
      },
    };

    return builder;
  }

  const client = {
    auth: {
      async getUser(token) {
        calls.push({ type: 'auth.getUser', token });
        return {
          data: authUser ? { user: authUser } : {},
          error: authError,
        };
      },
    },
    from(table) {
      calls.push({ type: 'from', table });
      return createBuilder(table);
    },
  };

  return {
    calls,
    createClient() {
      calls.push({ type: 'createClient' });
      return client;
    },
  };
}

function assertNoSecretValues(body, secretValues) {
  const serialized = JSON.stringify(body);
  secretValues.filter(Boolean).forEach((secret) => {
    assert.equal(
      serialized.includes(secret),
      false,
      `response should not include secret value ${secret}`
    );
  });
}

module.exports = {
  assertNoSecretValues,
  clearApiRequireCache,
  createMockRequest,
  createMockResponse,
  createSupabaseMock,
  requireFreshApi,
  withEnv,
  withMockedModules,
};
