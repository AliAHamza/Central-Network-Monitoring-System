# 🌐 Central Network Monitoring & Management Platform

**Central Network Monitoring System**

A frontend-only web interface that connects directly to a Zabbix server via the Zabbix API using JSON-RPC 2.0 and `Fetch`.
Built with HTML5, CSS3, and Vanilla JavaScript, with no external libraries, backend, or build step, and works in air-gapped (internet-isolated) networks.

---

## 🚀 1. Running the Application

| Method | Steps |
| --- | --- |
| For Testing | Extract the archive and open `index.html` directly in your browser. |
| For Production (Recommended) | Copy the folder to a static web server (Nginx / Apache / IIS) running over **HTTPS**. |

Then, from the **Connection Settings** page:

1. `Zabbix Server URL`: e.g., `[https://zabbix.example.gov/zabbix](https://zabbix.example.gov/zabbix)` (`api_jsonrpc.php` is appended automatically).
2. `API Token`.
3. `Zabbix Version`: Leave as "Auto-detect". The version returned by the server is always used.
4. Click **Test Connection**. Actual test steps will be displayed, followed by server information.

> 💡 Traditional scripts were deliberately used instead of ES Modules because browsers block module loading when opening files via the `file://` protocol.

---

## ⚙️ 2. Zabbix Server Setup

### 👤 Monitoring Account and Token

1. Create a **dedicated user** and a role with minimum required privileges. **Do not use Super Admin.**

| Requirement | Recommended User Type |
| --- | --- |
| View only | User, with Read permission on required host groups |
| Host management + API Explorer | Admin, with Read/Write permissions on specific host groups |
| Managing users, roles, and proxies | Requires a Super Admin account in Zabbix. Best performed via the official Zabbix UI |

2. From `Users → API tokens`, generate a token for this user **with an expiration date**.

### 🌍 CORS

In Zabbix versions 6.0, 7.0, and 7.4, `api_jsonrpc.php` sends `Access-Control-Allow-Origin: *` by default, so you usually do not need to configure anything.
If a Proxy or WAF in front of it strips headers, you must allow `POST, OPTIONS` methods and the `Content-Type, Authorization` headers.
To restrict the origin strictly to your page (an example that requires review and testing on your server):

```nginx
# Inside the location block for api_jsonrpc.php
fastcgi_hide_header Access-Control-Allow-Origin;
add_header Access-Control-Allow-Origin "https://noc.example.gov" always;

```

```apache
<Files "api_jsonrpc.php">
    Header set Access-Control-Allow-Origin "https://noc.example.gov"
    # If Apache strips the Authorization header (version 6.4 and later)
    CGIPassAuth On
</Files>

```

Opening the page via `file://` sets its origin to `null`, which will stop working once origin restrictions are applied.

### 🛡️ Content Security Policy (CSP)

In `index.html`, `connect-src` allows any server because the URL is user-defined. When deploying to production, replace `http: https:` with your specific server URL.

---

## 🔒 3. Security — Limitations to Understand

* **Authentication credentials cannot be completely hidden securely in a Frontend application.** A user of the page can extract the token from browser developer tools while it is running.
* The token stays in page memory only: it is not stored in files, not saved to `localStorage`, never logged to the Console, and is cleared upon page reload.
* Only preferences are saved in the browser: server URL, version, language, theme mode, refresh interval, and fetch limit.
* Hiding buttons and restricting API Explorer to Admins are **UI conveniences, not security enforcement**. Permissions are enforced by the Zabbix server.
* Every modification or deletion operation requires confirmation, and deletion requires typing the exact object name.
* Server data is rendered as plain text rather than HTML, and CSV exports are protected against formula injection.
* In API Explorer, secrets are masked in the displayed **Request**. However, the **Response** is shown exactly as returned by the server (such as `token.generate`).
* If you genuinely need to hide the token, support Single Sign-On (SSO), or maintain independent audit logs, an intermediary Backend is required, which is outside the scope of this project.

---

## 📄 4. Pages

| Page | Content | Key Methods |
| --- | --- | --- |
| Dashboard | Statistics, device type cards, charts, recent events and problems | `host.get` `problem.get` `trigger.get` `event.get` |
| Devices (8 types) | View, search, filter, add, edit, delete, host detail page with metrics and problem history | `host.*` `hostinterface.*` `item.get` |
| Problem Center | Active and resolved problems, severity filtering, details, acknowledge and close | `problem.get` `event.acknowledge` |
| Events | Event log with acknowledgments and CSV export | `event.get` |
| Performance | CPU, RAM, Disk, traffic, interfaces, packet loss, availability, response time, and any numeric item | `item.get` `history.get` `trend.get` |
| Reports | Hosts, problems, downtime, network, servers, by time period. CSV and Print/PDF |  |
| Zabbix Administration | Host groups, templates, items, triggers, history, acknowledgments, discovery, maps, graphs, dashboards, users, tokens, user groups, roles, actions, maintenance, proxies, media types, SLA, services, export and import | Methods per group |
| API Explorer | All methods categorized, parameters, execution, request & response inspection, copy | `NOC.api.exchange` |

### 🏷️ Device Classification

Zabbix does not have a native "device type" field, so the type is determined in the following order:

1. Host tag `device_type` with one of the values: `router` `switch` `camera` `nvr` `server` `ap` `ups` `other` (**most accurate**, automatically added when creating or editing devices from this interface).
2. The Type field in Inventory.
3. Keywords in host group names, then template names, then host names. Displayed with `≈` next to it to indicate it is an estimate.

### 📊 Chart Data Sources

Items are discovered using standard template keys (`system.cpu.util`, `vm.memory.*`, `vfs.fs.*`, `net.if.in/out`, `icmpping*`, etc.). If no item exists for a metric, the page states this rather than displaying placeholder data.
Up to 24 hours uses `History`; longer periods use `Trends` supplemented with the most recent hour from `History`.

---

## 🔄 5. Version Differences

| Topic | Handling |
| --- | --- |
| Authentication | `auth` property prior to 6.4, and `Authorization` header starting from 6.4 (`auth` removed in 7.2) |
| Host Groups | `selectGroups` prior to 6.2, `selectHostGroups` thereafter, and `templategroup` starting from 6.2 |
| Proxies | Field names changed in 7.0 |
| Applications | Removed in 5.4; the page displays item tags instead |
| Method Availability | Upon connection, an **unauthenticated** batch request is sent; the server rejects it before execution, and method existence is inferred from the rejection type |

---

## 📁 6. File Structure

```text
network-monitoring/
├── index.html
├── css/          style.css · dashboard.css · responsive.css
├── js/
│   ├── app.js            Layout, routing, and auto-refresh
│   ├── zabbix-api.js     Central JSON-RPC client
│   ├── api-catalog.js    Method catalog
│   ├── connection.js     Session and connection page
│   ├── data.js           Shared logic (classification, status, version differences)
│   ├── i18n.js · ui.js · charts.js
│   ├── dashboard.js · hosts.js · problems.js · events.js
│   ├── graphs.js · reports.js · resources.js · api-explorer.js
├── assets/       images/ · icons/ · logo/
└── README.md

```

Using the API client from any file:

```js
const hosts = await NOC.api.call('host.get', { output: ['hostid', 'name'] });

```

---

## 🎨 7. Logo

The file `assets/logo/logo.png` is a **placeholder and not the final logo**. Replace it with your logo using the same filename.

---

## 🧪 8. What Was Tested and Untested

**Tested** (Chromium browser) against a live Zabbix API built from official source for versions **6.0.50, 7.0.33, and 7.4.17** with PostgreSQL and test data:
Opening all pages, adding/editing/deleting hosts and host groups, modifications to maintenance, services, SLA, users, and media types, export and import, reports and CSV exports, API Explorer, User and Admin accounts, invalid and expired tokens, server disconnection, auto-refresh, Arabic and English languages, light and dark modes, mobile and tablet viewports, and running via `file://`.
Live data collection, problem acknowledgment, and problem closing were tested on **7.0** only (the only version run alongside an active Zabbix server and agent).

**Untested:** Versions 6.4 and 7.2, Firefox and Safari browsers, the HTTPS/CORS/Apache configurations shown above, performance with thousands of devices, and executing every individual API method separately.

---

## ⚠️ 9. Known Limitations

* Visual input forms are available for **Hosts** and **Problem Acknowledgments**. Other resource groups are added and edited via a **JSON editor** with pre-built templates.
* There is no visual editor for Zabbix maps or dashboards. Map rendering is schematic without icon images.
* Lists fetch up to 1,000 records by default (configurable under advanced options), displaying a warning when the limit is reached.
* Network and Server reports are capped at 300 items at a time. Select a host group to narrow the scope.
* The Outage/Downtime report relies on triggers built on availability items, and its availability percentage is an estimate.
* Admin button visibility depends on the user type. If a role restricts a specific method, the server will return a permission error upon execution.
* Method descriptions and parameters in the API Explorer are summarized. Refer to the official documentation link provided for each method.

---

## 🛠️ 10. Troubleshooting

| Message | Possible Cause |
| --- | --- |
| Unable to reach server | Incorrect URL, server down, untrusted TLS certificate (open the URL once in the browser to verify), or CORS issue |
| Mixed Content | The page is loaded over HTTPS while the server URL uses HTTP |
| Not authorized | Invalid, expired, or disabled token, or the web server is stripping the `Authorization` header (try `"auth property"` for versions prior to 7.2) |
| No permissions to call | The user's role does not permit calling this method |
| Devices showing "Unknown" | No interface-based checks configured (e.g., trapper-only or ICMP-only devices); status depends on interface availability in Zabbix |
