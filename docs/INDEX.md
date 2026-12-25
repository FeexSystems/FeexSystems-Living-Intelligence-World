# FeexSystems Documentation Index

Complete documentation for the FeexSystems Living Intelligence World platform.

## 🚀 Getting Started

**New to FeexSystems?**

1. Start with: **[OPENAPI_README.md](OPENAPI_README.md)** - Overview & quick start
2. Then: **[API_QUICK_REFERENCE.md](API_QUICK_REFERENCE.md)** - All endpoints at a glance
3. For implementation: **[INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md)** - Your framework examples

---

## 📚 Documentation Files

### Specifications

#### `openapi.3.0.yaml` ⭐ MAIN SPEC
- **Format**: YAML (human-readable)
- **Purpose**: Complete OpenAPI 3.0 specification
- **Contents**:
  - 50+ endpoints documented
  - Request/response schemas
  - Error codes
  - Rate limiting
  - Authentication schemes
  - Global headers
  - Examples
- **Use for**: Version control, editing, CI/CD, spec validation
- **Size**: ~1700 lines
- **Status**: Production-ready ✅

#### `api/openapi.json`
- **Format**: JSON (machine-readable)
- **Purpose**: Machine-readable OpenAPI artifact (lives at `docs/api/openapi.json`)
- **Use for**: Tooling, code generation, automation
- **Note**: `openapi.3.0.json` at the docs root is not present; regenerate from
  `openapi.3.0.yaml` if a bundled JSON is needed

---

### Guides

#### `OPENAPI_README.md` 📖 START HERE
- **Purpose**: Complete introduction to OpenAPI spec
- **Contents**:
  - What's documented
  - Quick start guide
  - Feature overview
  - Architecture principles
  - How to use this documentation
  - Common patterns
  - Error codes
  - Tools & integration summary
- **Audience**: Everyone
- **Length**: Medium read

#### `API_QUICK_REFERENCE.md` ⚡ FOR FAST LOOKUPS
- **Purpose**: Quick lookup reference
- **Contents**:
  - All endpoints in table format
  - Authentication methods
  - Response schemas
  - Query parameters
  - Rate limits
  - Error codes
  - Common patterns
  - Example requests
  - Development notes
- **Audience**: Developers integrating API
- **Use when**: Need endpoint details or quick answer
- **Length**: Quick reference

#### `OPENAPI_GUIDE.md` 📚 COMPREHENSIVE OVERVIEW
- **Purpose**: Detailed explanation of OpenAPI spec
- **Contents**:
  - Overview of what's documented
  - Key features & architecture
  - How to use specification
  - Tools (Swagger, Redoc, etc.)
  - Client generation
  - Examples for each endpoint category
  - World Model concepts
  - Error handling
  - Development vs production
- **Audience**: API developers, architects
- **Length**: Deep dive
- **Read when**: Understanding API design

#### `INTEGRATION_GUIDE.md` 🔧 IMPLEMENTATION EXAMPLES
- **Purpose**: Step-by-step integration instructions
- **Contents**:
  - OpenAPI documentation tools (Docker, npm, etc.)
  - Client generation (TypeScript, Python, Go, Java, C#)
  - Testing & validation
  - IDE setup (VS Code, JetBrains, etc.)
  - Framework examples:
    - React + TypeScript
    - Next.js
    - Vue 3
    - Python/Flask
    - Go/Gin
  - Deployment & CI/CD
  - Best practices
- **Audience**: Frontend, backend, fullstack engineers
- **Use when**: Integrating API into your app
- **Length**: Practical guide with examples

#### `INDEX.md` (This File)
- **Purpose**: Documentation index and navigation
- **Contents**: File descriptions and where to start

---

## 🎯 Quick Navigation by Role

### I'm a Frontend Developer

1. Start: [OPENAPI_README.md](OPENAPI_README.md#quick-start) - Quick Start
2. Generate client: [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md#client-library-generation) - Client Generation
3. Framework example: [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md#popular-frameworks) - React/Next.js/Vue
4. Quick ref: [API_QUICK_REFERENCE.md](API_QUICK_REFERENCE.md) - Endpoints table

### I'm a Backend Developer

1. Start: [OPENAPI_GUIDE.md](OPENAPI_GUIDE.md) - Detailed overview
2. Endpoints: [API_QUICK_REFERENCE.md](API_QUICK_REFERENCE.md#endpoints) - All endpoints
3. Implementation: [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md#popular-frameworks) - Python/Go examples
4. Testing: [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md#testing--validation) - Contract testing

### I'm a DevOps/Platform Engineer

1. Start: [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md#deployment--cicd) - Deployment section
2. CI/CD: GitHub Actions examples, Kubernetes config
3. Docker: Documentation tools setup
4. Monitoring: Health check endpoints in [API_QUICK_REFERENCE.md](API_QUICK_REFERENCE.md#health--status)

### I'm a Product Manager / API Designer

1. Start: [OPENAPI_README.md](OPENAPI_README.md) - Overview
2. Architecture: [OPENAPI_GUIDE.md](OPENAPI_GUIDE.md#api-architecture-overview) - Architecture section
3. Features: [OPENAPI_README.md](OPENAPI_README.md#-features-documented) - What's documented
4. Spec: [openapi.3.0.yaml](openapi.3.0.yaml) - Full specification

### I'm Testing / QA

1. Start: [API_QUICK_REFERENCE.md](API_QUICK_REFERENCE.md) - All endpoints
2. Testing tools: [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md#testing--validation) - Postman, Insomnia
3. Error codes: [API_QUICK_REFERENCE.md](API_QUICK_REFERENCE.md#error-codes) - Error code reference
4. Examples: [OPENAPI_GUIDE.md](OPENAPI_GUIDE.md#examples) - Request/response examples

---

## 🗺️ Documentation Map

```
docs/
├── INDEX.md (this file)
│   └── You are here
│
├── 📋 SPECIFICATIONS
│   ├── openapi.3.0.yaml ⭐ MAIN SPEC
│   │   └── API specification (core World Model/auth/billing surface)
│   ├── api/openapi.json
│   │   └── Machine-readable OpenAPI artifact
│   └── FEEXSYSTEMS-API-CATALOGUE.md
│       └── Full route inventory for all implemented /api/* routers
│
├── 📖 GUIDES
│   ├── OPENAPI_README.md 📖 START HERE
│   │   └── Quick overview & how to use docs
│   ├── API_QUICK_REFERENCE.md ⚡ FAST LOOKUP
│   │   └── Endpoint tables, quick answers
│   ├── OPENAPI_GUIDE.md 📚 COMPREHENSIVE
│   │   └── Detailed specification overview
│   └── INTEGRATION_GUIDE.md 🔧 IMPLEMENTATION
│       └── Step-by-step integration examples
│
└── 🛠️ ADDITIONAL
    ├── ARCHITECTURE.md (if exists)
    ├── WORLD_MODEL.md (if exists)
    ├── AUTHENTICATION.md (if exists)
    └── DEPLOYMENT.md (if exists)
```

---

## 📊 Specification Coverage

### Platform Catalogues (repo-intelligence-audit, 2026-12-24)

Evidence-cited inventory docs generated from verified source:

- `FEEXSYSTEMS-SERVICE-CATALOGUE.md` — all `server/lib/services/` modules
- `FEEXSYSTEMS-FEATURE-MATRIX.md` — features ↔ surfaces ↔ audit status (+ worlds inventory)
- `FEEXSYSTEMS-API-CATALOGUE.md` — full `/api/*` mount + route inventory
- `FEEXSYSTEMS-ARCHITECTURE-MAP.md` — runtime topology and principle anchors
- `FEEXSYSTEMS-COMMERCIAL-READINESS.md` — plans, payments, entitlements
- `FEEXSYSTEMS-REMEDIATION-PLAN.md` — F00b–F12 finding dispositions
- `FEEXSYSTEMS-LLM-SERVICE-MAP.md` — provider adapters, registry, routing
- `audit/DOCS-VS-IMPLEMENTATION-2026-12-24.md` — docs-vs-code gap audit

> **Coverage note:** `openapi.3.0.yaml` documents the core World Model, auth,
> billing, admin, marketing-telemetry and users surface. The remaining routers
> (teams, security, devops, ai, knowledge, farm, rental, operations, mcp, e2b,
> subscriptions, paystack, usage, marketing CRUD/graph, omni/*, errors,
> bq-remote, lab/voice, robotics) are catalogued in
> `FEEXSYSTEMS-API-CATALOGUE.md` pending OpenAPI coverage.

### Endpoints Documented: 50+

**Public (No Auth)**: 20+ endpoints
- Health checks
- World Model projects & graph
- Evidence ledger
- Navigator (search)
- Omni-Command
- Marketing telemetry

**Authenticated**: 20+ endpoints
- User profile
- Sessions
- Billing
- Users management
- World Model sync

**Admin-Only**: 10+ endpoints
- Metrics & analytics
- User management
- Security & audit
- System health

### Schemas Documented: 30+

- User, Session, Project, Technology, Artifact
- Evidence, Graph (nodes/edges)
- Billing, Admin, Marketing schemas
- Error responses
- Pagination

### Features Documented

✅ All endpoints with method, path, auth, rate limit
✅ Request/response schemas with examples
✅ Error codes (15+ types)
✅ Rate limiting tiers (5 different limits)
✅ Authentication schemes (4 methods)
✅ Global headers (request tracking, rate limits)
✅ World Model concepts (evidence, graph, temporal)
✅ Streaming responses (SSE)
✅ Role-based access control (USER, ADMIN, SUPER_ADMIN)
✅ World Model versioning & temporal reconstruction

---

## 🛠️ Using the OpenAPI Specification

### View Documentation

```bash
# Interactive (Swagger UI)
docker run -p 8080:8080 \
  -e SWAGGER_JSON=/specs/openapi.3.0.yaml \
  -v $(pwd)/docs:/specs \
  swaggerapi/swagger-ui

# Beautiful static (Redoc)
docker run -p 8000:8080 \
  -e SPEC_URL=file:///specs/openapi.3.0.yaml \
  -v $(pwd)/docs:/specs \
  redocly/redoc

# Online (no install needed)
# https://editor.swagger.io → Import File
```

### Generate Client

```bash
# TypeScript
openapi-generator-cli generate \
  -i docs/openapi.3.0.yaml \
  -g typescript-fetch \
  -o generated/typescript-client

# Python
openapi-generator-cli generate \
  -i docs/openapi.3.0.yaml \
  -g python \
  -o generated/python-client

# Go, Java, C#, etc.
```

### Test Endpoints

```bash
# Postman: Import openapi.3.0.yaml
# Insomnia: Import openapi.3.0.yaml
# cURL: See examples in API_QUICK_REFERENCE.md
# Newman: CLI testing (npm install -g newman)
```

---

## 📈 API Statistics

| Metric | Count |
|--------|-------|
| Total Endpoints | 50+ |
| Documented Schemas | 30+ |
| Error Code Types | 15 |
| Rate Limit Tiers | 5 |
| Authentication Methods | 4 |
| Public Endpoints | 20+ |
| Authenticated Endpoints | 20+ |
| Admin Endpoints | 10+ |
| Supported Languages (Client Gen) | 50+ |

---

## 🎓 Learning Path

### Beginner

1. ✅ [OPENAPI_README.md](OPENAPI_README.md) - 15 min read
2. ✅ [API_QUICK_REFERENCE.md](API_QUICK_REFERENCE.md) - Bookmark for lookup
3. ✅ Test in Swagger UI - 10 min
4. ✅ Make your first request - 5 min

**Total**: ~30 minutes to get started

### Intermediate

1. ✅ [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md) - Choose your framework
2. ✅ Generate client for your language
3. ✅ Set up IDE integration
4. ✅ Build simple integration

**Total**: 1-2 hours

### Advanced

1. ✅ [OPENAPI_GUIDE.md](OPENAPI_GUIDE.md) - Deep dive
2. ✅ Read [openapi.3.0.yaml](openapi.3.0.yaml) directly
3. ✅ Understand World Model concepts
4. ✅ Set up CI/CD validation
5. ✅ Contribute spec improvements

**Total**: 2-4 hours

---

## 🔗 External Resources

### OpenAPI Tools

- **Online Editor**: https://editor.swagger.io
- **OpenAPI Tools List**: https://openapi.tools/
- **OpenAPI Generator**: https://openapi-generator.tech/
- **Swagger UI**: https://swagger.io/tools/swagger-ui/
- **Redoc**: https://redoc.ly/

### Learning

- **OpenAPI Specification**: https://spec.openapis.org/
- **OpenAPI Best Practices**: https://swagger.io/resources/webinars/
- **AsyncAPI** (for events): https://www.asyncapi.com/

### Tools

- **Postman**: https://www.postman.com/
- **Insomnia**: https://insomnia.rest/
- **Thunder Client** (VS Code): https://www.thunderclient.com/
- **REST Client** (VS Code): https://marketplace.visualstudio.com/items?itemName=humao.rest-client

---

## ❓ FAQ

### Q: Which file should I read first?
**A**: Start with [OPENAPI_README.md](OPENAPI_README.md) (5 min), then go to [API_QUICK_REFERENCE.md](API_QUICK_REFERENCE.md) for your task.

### Q: How do I view interactive API docs?
**A**: Use Docker commands in [OPENAPI_README.md](OPENAPI_README.md#-quick-start) or visit https://editor.swagger.io

### Q: How do I generate a TypeScript client?
**A**: See [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md#typescript-client)

### Q: What's the base URL?
**A**: 
- Production: `https://api.feexsystems.codes`
- Development: `http://localhost:3001`

### Q: How do I authenticate?
**A**: See [API_QUICK_REFERENCE.md](API_QUICK_REFERENCE.md#authentication) for authentication options

### Q: What are the rate limits?
**A**: See [API_QUICK_REFERENCE.md](API_QUICK_REFERENCE.md#rate-limiting) or [OPENAPI_GUIDE.md](OPENAPI_GUIDE.md#6-rate-limiting-documentation)

### Q: Is the API production-ready?
**A**: Yes! ✅ The specification is complete and production-tested.

---

## 📝 Document Maintenance

| Document | Last Updated | Status | Maintainer |
|----------|--------------|--------|-----------|
| openapi.3.0.yaml | 2026-09-14 | ✅ Current | Engineering |
| OPENAPI_README.md | 2026-09-14 | ✅ Current | Docs |
| API_QUICK_REFERENCE.md | 2026-09-14 | ✅ Current | Docs |
| OPENAPI_GUIDE.md | 2026-09-14 | ✅ Current | Docs |
| INTEGRATION_GUIDE.md | 2026-09-14 | ✅ Current | Docs |
| INDEX.md | 2026-09-14 | ✅ Current | Docs |

---

## 🤝 Contributing

To update documentation:

1. **Update the spec first**: `docs/openapi.3.0.yaml`
2. **Validate**: `swagger-cli validate docs/openapi.3.0.yaml`
3. **Update guides** accordingly
4. **Regenerate JSON**: `swagger-cli bundle` (if needed)
5. **Commit**: Include spec changes
6. **Review**: Document PR with spec changes

---

## 📞 Support

- **API Issues**: Check [API_QUICK_REFERENCE.md](API_QUICK_REFERENCE.md#error-codes)
- **Implementation Help**: See [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md) for your framework
- **Documentation Issues**: Check INDEX.md and related guides
- **General Questions**: Start with [OPENAPI_README.md](OPENAPI_README.md)

---

## ✨ Highlights

- 📋 **Complete**: 50+ endpoints documented
- 🎯 **Production-Ready**: Spec is stable and versioned
- 🛠️ **Developer-Friendly**: Multiple guides for different roles
- 🔧 **Tool-Friendly**: Works with Postman, Insomnia, IDE plugins
- 📚 **Well-Organized**: Easy navigation and quick references
- ✅ **Validated**: Specification validated and maintained
- 🌍 **Multilingual**: Client generation for 50+ languages
- 🚀 **Up-to-Date**: Generated from latest server routes

---

## 📄 License

FeexSystems API Documentation - Proprietary  
All rights reserved © 2026 FeexSystems

---

**Quick Links**:
- 🚀 [Quick Start](OPENAPI_README.md#-quick-start)
- ⚡ [Fast Lookup](API_QUICK_REFERENCE.md)
- 📋 [Full Spec](openapi.3.0.yaml)
- 🔧 [Integration](INTEGRATION_GUIDE.md)

**Version**: 2.0.0  
**Updated**: 2026-09-14  
**Status**: Production Ready ✅
