import { Output, Services } from "~templates-utils";
import { Input } from "./meta";

// Taskdesk (https://github.com/taskdeskdev/taskdesk, docs/deploy.md "Easypanel").
//
// Without a Tailscale auth key: the Taskdesk network. Easypanel's domain for this service reaches only Headscale (the
// network's coordination server and relay) on port 8080, never the web UI; 3478/udp is STUN. The join code for the
// desktop or phone app is in the service's logs.
// With a Tailscale auth key: Tailscale inside the container instead, no domain and no port at all.
export function generate(input: Input): Output {
  const services: Services = [];
  const tailscale = !!input.tailscaleAuthKey;

  services.push({
    type: "app",
    data: {
      serviceName: input.appServiceName,
      source: { type: "image", image: input.appServiceImage },
      env: (tailscale
        ? [
            `TASKDESK_NETWORK=tailscale`,
            `TS_AUTHKEY=${input.tailscaleAuthKey}`,
            `TS_HOSTNAME=${input.appServiceName}`,
          ]
        : [
            `TASKDESK_NETWORK=mesh`,
            `TASKDESK_MESH_TLS=proxy`,
            `TASKDESK_MESH_HOST=$(PRIMARY_DOMAIN)`,
          ]
      ).join("\n"),
      domains: tailscale ? [] : [{ host: "$(EASYPANEL_DOMAIN)", port: 8080 }],
      ports: tailscale ? [] : [{ published: 3478, target: 3478, protocol: "udp" }],
      mounts: [
        { type: "volume", name: "data", mountPath: "/srv/taskdesk" },
        { type: "volume", name: "home", mountPath: "/home/taskdesk" },
      ],
      deploy: { capDrop: ["ALL"] },
    },
  });

  return { services };
}
