<p align="center">
    <img alt="PeaNUT" src="https://raw.githubusercontent.com/Brandawg93/PeaNUT/main/src/app/icon.svg" width="200px">
</p>

# PeaNUT

A Tiny Dashboard for Network UPS Tools

[![PayPal](https://img.shields.io/badge/paypal-donate-blue?logo=paypal)](https://www.paypal.com/cgi-bin/webscr?cmd=_donations&business=CEYYGVB7ZZ764&item_name=peanut&currency_code=USD&source=url)
[![GitHub Sponsors](https://img.shields.io/github/sponsors/brandawg93)](https://github.com/Brandawg93)
![Docker Pulls](https://img.shields.io/docker/pulls/brandawg93/peanut)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=Brandawg93_PeaNUT&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=Brandawg93_PeaNUT)

<img src="https://raw.githubusercontent.com/Brandawg93/PeaNUT/main/images/table.png" width="600px" />
<img src="https://raw.githubusercontent.com/Brandawg93/PeaNUT/main/images/charts.png" width="600px" />

## Features

- Monitor UPS devices connected to your network via [NUT](https://networkupstools.org)
- View real-time statistics and status of UPS devices
- Customizable dashboard layout
- Supports multiple UPS devices
- Execute commands on UPS devices
- View and control individually numbered outlets when the NUT driver exposes per-outlet data or commands.
- Configure settings through a user-friendly UI
- Manual configuration via YAML file
- Access NUT server directly via terminal
- API access for integration with other tools
- [InfluxDB](https://www.influxdata.com) v2 integration for monitoring via [Grafana](https://grafana.com)
- [Prometheus](https://prometheus.io) support for monitoring and alerting
- Customizable widgets for [Homepage](https://gethomepage.dev) integration
- Detailed [documentation](https://github.com/Brandawg93/PeaNUT/wiki) and examples available

## Platform Support

PeaNUT supports the following platforms:

- `linux/amd64` (x86-64)
- `linux/arm64` (ARM 64-bit, including Raspberry Pi 4+)

**Note:** Raspberry Pi 3 and older models (arm/v7) are no longer supported as of version 5.17.0. Please use arm64-capable hardware (Raspberry Pi 4 or newer).

## Installation

Install using Docker

### docker run

```bash
docker run -v ${PWD}/config:/config -p 8080:8080 --restart unless-stopped \
--env WEB_PORT=8080 brandawg93/peanut
```

### docker-compose.yml

```yaml
services:
  peanut:
    image: brandawg93/peanut:latest
    container_name: PeaNUT
    restart: unless-stopped
    # The container runs as UID/GID 1000:1000. The host directory mounted at
    # /config must be writable by that user — otherwise settings made in the
    # web UI will not persist across restarts. If you see "EACCES: permission
    # denied, access '/config'" in the logs:
    #   - chown -R 1000:1000 /path/to/config        on the host, or
    #   - set `user: "<host-uid>:<host-gid>"` to match the host dir owner.
    # Note: PUID/PGID environment variables are not supported.
    volumes:
      - /path/to/config:/config
    ports:
      - 8080:8080
    environment:
      - WEB_PORT=8080
```

### compile from source

```bash
git clone https://github.com/Brandawg93/PeaNUT.git
cd PeaNUT
npm i -g pnpm # only if you don't have pnpm installed
pnpm i
pnpm run build:local
pnpm run start:local
```

More examples can be found in the [examples](https://github.com/Brandawg93/PeaNUT/tree/main/examples) folder.

### End-to-end tests

With Docker running, install the Playwright browsers with `pnpm exec playwright install`, then run `pnpm test:e2e`. The command runs both authentication modes and generates temporary credentials for the test servers. You can run a single mode with `pnpm test:e2e enabled` or `pnpm test:e2e disabled`. The disabled-auth suite also starts a local ntfy server and verifies authenticated publishing and subscription through PeaNUT.

## Environment Variables

| Variable            | Default         | Description                                       |
| ------------------- | --------------- | ------------------------------------------------- |
| WEB_HOST            | localhost       | Hostname of web server                            |
| WEB_PORT            | 8080            | Port of web server                                |
| WEB_USERNAME        | undefined       | Initial username (used for auto-creation)         |
| WEB_PASSWORD        | undefined       | Initial password (used for auto-creation)         |
| AUTH_DISABLED       | false           | Set to 'true' to disable authentication           |
| AUTH_SECRET         | Generated       | Keeps browser sessions valid across restarts      |
| BASE_PATH           | undefined       | Base path for reverse proxy                       |
| SSL_CERT_PATH       | undefined       | Path to SSL certificate file                      |
| SSL_KEY_PATH        | undefined       | Path to SSL private key file                      |
| DISABLE_CONFIG_FILE | undefined       | If set to 'true', disables all config file saving |
| NOTIFICATIONS       | undefined       | Notification settings as a JSON object            |
| NTFY_SERVER_URL     | https://ntfy.sh | ntfy base URL trusted by this PeaNUT deployment   |
| DEBUG               | false           | Enable debug logging for server components        |

## Reverse Proxies

For detailed reverse proxy configuration instructions, see the [Reverse Proxy Setup Wiki](https://github.com/Brandawg93/PeaNUT/wiki/Reverse-Proxy-Setup-for-PeaNUT).

**Note**: If you encounter issues with missing favicon or font loading errors, please check the troubleshooting section in the wiki for additional `sub_filter` rules.

## Configuration

Configuration is primarily done via the UI, but manual configuration can be done via the `/config/settings.yml` file within the container. More information can be found on the [wiki](https://github.com/Brandawg93/PeaNUT/wiki/YAML-Configuration).

### Notifications

Open **Settings → Notifications**, enable ntfy, and enter the topic you subscribe to. PeaNUT uses `https://ntfy.sh` by default. For a self-hosted server, set `NTFY_SERVER_URL` to its base URL in your PeaNUT deployment and restart PeaNUT. Use a protected topic and HTTPS when sending credentials. **Send test** checks that ntfy accepts a message with your current form settings. Choose your alerts, enable notifications, and click **Apply**. You can also send alerts to the PeaNUT log.

- **UPS power** alerts when a UPS switches to battery and when line power returns.
- **Low battery runtime** alerts once per battery outage when the reported runtime falls below the selected threshold.
- **NUT server reachability** alerts when an enabled NUT server becomes unreachable and when it responds again.

PeaNUT checks every 10 seconds and tracks alert state in memory. If monitoring starts while a UPS is already on battery or a NUT server is down, PeaNUT reports that condition on its first successful observation. PeaNUT and the notification destination need to be reachable for delivery during an outage. Failed sends are logged.

For manual configuration, add a `NOTIFICATIONS` object to `settings.yml` or pass the equivalent JSON through the `NOTIFICATIONS` environment variable. As with other settings, YAML values take precedence over the environment.

```yaml
NOTIFICATIONS:
  enabled: true
  power: true
  reachability: true
  lowRuntimeMinutes: 5
  ntfy:
    url: https://ntfy.sh
    topic: my-ups-alerts
    authMethod: token
    credential: replace-with-your-ntfy-token
```

The `ntfy.url` value must match the deployment’s ntfy base URL. If the deployment URL changes, reconfigure the destination and its credentials in Settings. Set `lowRuntimeMinutes` to `null` to turn off the runtime alert. Omit `server` to monitor all enabled NUT servers, or use a `host:port` value to monitor one. For ntfy authentication, use `authMethod: password` with `username` and `credential`, or `authMethod: none` for a server without authentication. Configuration exports include saved credentials.

### Chart history

By default the charts start empty and collect readings while the page is open. If PeaNUT exports to InfluxDB 2.x, they can start with the readings stored there: turn on **Show history in the charts** in Settings > InfluxDB, or set `INFLUX_READ_HISTORY: true` in `settings.yml`. The token then also needs read access to the bucket.

## Authentication

PeaNUT provides a single-user authentication system. Passwords are stored securely using bcrypt hashing.

### Initial Setup

On the first run, if no user is configured, you will be automatically redirected to a setup page to create your administrator account.

### Automated Creation

You can skip the manual setup by providing `WEB_USERNAME` and `WEB_PASSWORD` as environment variables. PeaNUT will automatically create the user account on startup if it doesn't already exist.

### Keeping Sessions Across Restarts

When `AUTH_SECRET` is unset, PeaNUT generates a secret in memory. After a restart, the new secret invalidates existing browser sessions and users need to sign in again.

To keep unexpired sessions valid across restarts, generate a secret once with `openssl rand -base64 32` and set `AUTH_SECRET` to that value in your deployment's environment configuration. Keep the value private and reuse it on each restart. If you run multiple replicas of the same PeaNUT instance, give each replica the same value. Changing the value invalidates existing sessions.

### Disabling Authentication

If you prefer to run PeaNUT without authentication, set the `AUTH_DISABLED` environment variable to `true`.

### API Access

API calls require Basic Authentication (unless disabled). Include an Authorization header with the Base64 encoded credentials:
`Authorization: Basic <encoded username:password>`

## API

| API Call                                                  | Description                                                               |
| --------------------------------------------------------- | ------------------------------------------------------------------------- |
| `GET /api/ping`                                           | Health check endpoint that returns "pong"                                 |
| `GET /api/v1/info`                                        | Retrieves information about the PeaNUT application                        |
| `GET /api/v1/version`                                     | Retrieves the version of the NUT server currently in use                  |
| `GET /api/v1/netversion`                                  | Retrieves the version of the network protocol currently in use            |
| `GET /api/v1/devices`                                     | Retrieves information about all UPS devices                               |
| `GET /api/v1/devices/[ups]`                               | Retrieves information about the specified UPS device                      |
| `GET /api/v1/devices/[ups]/vars`                          | Retrieves all variables for the specified UPS device                      |
| `GET /api/v1/devices/[ups]/var/[param]`                   | Retrieves value for a single parameter of the specified UPS device        |
| `POST /api/v1/devices/[ups]/var/[param]`                  | Saves value for a single parameter of the specified UPS device            |
| `GET /api/v1/devices/[ups]/var/[param]/description`       | Retrieves description for a single parameter of the specified UPS device  |
| `GET /api/v1/devices/[ups]/var/[param]/type`              | Retrieves type for a single parameter of the specified UPS device         |
| `GET /api/v1/devices/[ups]/var/[param]/enum`              | Retrieves enum values for a single parameter of the specified UPS device  |
| `GET /api/v1/devices/[ups]/var/[param]/range`             | Retrieves range values for a single parameter of the specified UPS device |
| `GET /api/v1/devices/[ups]/commands`                      | Retrieves available commands for the specified UPS device                 |
| `POST /api/v1/devices/[ups]/command/[command]`            | Executes a given command for the specified UPS device                     |
| `GET /api/v1/devices/[ups]/command/[command]/description` | Retrieves description for a single command of the specified UPS device    |
| `GET /api/v1/devices/[ups]/description`                   | Retrieves the description for the specified UPS device                    |
| `GET /api/v1/devices/[ups]/clients`                       | Retrieves the connected clients for the specified UPS device              |
| `GET /api/v1/devices/[ups]/rwvars`                        | Retrieves writable variables for the specified UPS device                 |
| `GET /api/v1/metrics`                                     | Metrics endpoint for prometheus                                           |
| `GET /api/ws`                                             | WebSocket endpoint for direct NUT server communication                    |

### PeaNUT Metadata (opt-in)

By default, API responses contain only values returned by the NUT server. You can opt-in to include PeaNUT-specific metadata by adding `?meta=true` to requests.

- When enabled for `GET /api/v1/devices`, each device object will include:
  - `peanut.device_id`: The NUT device identifier (UPS name)
  - `peanut.server`: The NUT server host:port that provided the data

- When enabled for `GET /api/v1/devices/[ups]`, the response will include the same fields.

## Homepage Support

For information about how to set up Homepage, check the [Homepage docs](https://gethomepage.dev/widgets/services/peanut/).

Ex:

```yaml
widget:
  type: peanut
  url: http://peanut.host.or.ip:port
  key: nameofyourups
```

Or use the `customapi` widget for complete customization!

Ex:

```yaml
widget:
  type: customapi
  url: http://{HOSTNAME}:{PORT}/api/v1/devices/{UPS_NAME}
  mappings:
    - field: battery.charge
      label: Battery Charge
      format: percent
    - field: battery.runtime
      label: Battery Runtime
      format: duration
    - field: ups.load
      label: UPS Load
      format: percent
    - field: ups.status
      label: UPS Status
      format: text
      remap:
        - value: OL
          to: Online
        - value: OB
          to: On Battery
        - value: LB
          to: Low Battery
        - any: true
          to: Unknown
```

## Glance Support

For information about how to set up Glance, check the [Glance docs](https://github.com/glanceapp/glance).

Example:

<img src="https://raw.githubusercontent.com/Brandawg93/PeaNUT/main/images/glance.png" width="600px" />

```yaml
- type: custom-api
  title: UPS
  cache: 5m
  url: http://{HOSTNAME}:{PORT}/api/v1/devices/{UPS_NAME}
  template: |
    {{ if .JSON.Exists "ups\\.status" }}
      {{ $jsonStatus := .JSON.String "ups\\.status" }}
      <div class="flex justify-between text-center">
        <div>
          <div class="color-highlight size-h3">{{ .JSON.Int "battery\\.charge" | formatNumber }}%</div>
          <div class="size-h6">BATTERY CHARGE</div>
        </div>
        <div>
          <div class="color-highlight size-h3">{{ concat (.JSON.String "battery\\.runtime") "s" | duration }} ({{ div (.JSON.Int "battery\\.runtime") 60 | formatNumber }} Wh)</div>
          <div class="size-h6">BATTERY RUNTIME</div>
        </div>
        <div>
          <div class="color-highlight size-h3">{{ .JSON.Int "ups\\.load" | formatNumber }}% ({{ .JSON.Int "ups\\.realpower" | formatNumber }} W / {{ .JSON.Int "ups\\.power" | formatNumber }} VA)</div>
          <div class="size-h6">UPS LOAD</div>
        </div>
        <div>
          <div class="color-highlight size-h3">
      {{ if eq $jsonStatus "OL" }}
          Online
      {{ else if eq $jsonStatus "OL CHRG" }}
            Online Charging
      {{ else if eq $jsonStatus "OB" }}
            On Battery
      {{ else if eq $jsonStatus "OB DISCHRG" }}
            On Battery Discharging
      {{ else if eq $jsonStatus "LB" }}
            Low Battery
      {{ else }}
            Unknown
      {{ end }}
          </div>
          <div class="size-h6">UPS STATUS</div>
        </div>
      </div>
    {{ else }}
      <div class="widget-error-header">
        <div class="color-negative size-h3">ERROR</div>
        <svg class="widget-error-icon" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z"></path>
        </svg>
      </div>
      <p class="break-all">UPS is unavailable</p>
    {{ end }}
```

## FAQ

**Question:** Chokidar is using lots of resources on my machine.

**Answer:** If you are using a Networked File Share, please see [#142](https://github.com/Brandawg93/PeaNUT/issues/142).

**Question:** Why can't I see multiple NUT devices on the display?

**Answer:** In order for PeaNUT to display multiple NUT devices, each UPS must have a unique identifier in the corresponding NUT configuration file. Make sure each UPS device has a distinct name/identifier in your NUT configuration to avoid conflicts and ensure proper display of all devices.

## Tested Devices

[A wiki](https://github.com/Brandawg93/PeaNUT/wiki/Tested-UPS-Devices) has been compiled of tested UPS devices. Look there for your device, or submit a report with the [Tested Device form](https://github.com/Brandawg93/PeaNUT/issues/new?template=tested_device.yml). After a maintainer reviews and approves the report, automation adds it to the wiki and closes the issue.

## Donate to Support PeaNUT

This project was made with you in mind. If you would like to show your appreciation for its continued development, please consider [sponsoring me on Github](https://github.com/sponsors/Brandawg93).

<details>
  <summary>Star History</summary>

[![Star History Chart](https://api.star-history.com/svg?repos=brandawg93/peanut&type=Date)](https://star-history.com/#brandawg93/peanut&Date)

</details>
