import React from 'react';
import { C, Callout, CodeTabs, DocCode, DocLink, DocTable, H2, H3, P, Strong, UL, type CodeTab } from '../components';
import type { DocPageDef } from '../types';
import { CLONE_AND_SETUP, COMPOSE, VERIFY_COMMANDS } from './shared';

type FirewallKind = 'ufw' | 'firewalld' | 'none';

interface DistroSpec {
  slug: string;
  title: string;
  navTitle: string;
  description: string;
  keywords: string[];
  /** Human-readable list of tested releases. */
  versions: React.ReactNode;
  /** Remove packages that conflict with Docker CE (optional). */
  removeConflicts?: string;
  /** Docker install: either one block or a set of tabs (e.g. per release). */
  dockerInstall: string | CodeTab[];
  dockerNotes?: React.ReactNode;
  /** Commands that enable + start the daemon and add the user to the docker group. */
  enableDocker: string;
  firewall: FirewallKind;
  firewallNotes?: React.ReactNode;
  selinux?: boolean;
  /** Command that installs git (and anything else the setup script needs). */
  prerequisites: string;
  uninstallDocker: string;
  troubleshooting?: React.ReactNode;
}

const UFW_COMMANDS = `
sudo ufw allow OpenSSH          # don't lock yourself out
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp          # HTTP/3
sudo ufw enable
sudo ufw status`;

const FIREWALLD_COMMANDS = `
sudo systemctl enable --now firewalld
sudo firewall-cmd --permanent --add-service=http --add-service=https
sudo firewall-cmd --permanent --add-port=443/udp      # HTTP/3
sudo firewall-cmd --reload
sudo firewall-cmd --list-all`;

const FirewallSection: React.FC<{ kind: FirewallKind; notes?: React.ReactNode }> = ({ kind, notes }) => (
  <>
    <H3>Firewall</H3>
    {kind === 'ufw' && (
      <>
        <P>
          Open HTTP and HTTPS (port 80 is required for the Let's Encrypt challenge). If you expose the control plane
          directly instead of through Caddy, also allow <C>4101/tcp</C>.
        </P>
        <DocCode code={UFW_COMMANDS} />
        <Callout tone="warning" title="Docker and ufw">
          <p>
            Ports published by Docker containers are handled in Docker's own iptables chains and are reachable even
            when ufw would deny them. Only publish what you intend to expose — the PulseGrid Compose file publishes 80
            and 443 only; ports 4101 and 4102 stay on the internal Docker network.
          </p>
        </Callout>
      </>
    )}
    {kind === 'firewalld' && (
      <>
        <P>
          Open HTTP and HTTPS (port 80 is required for the Let's Encrypt challenge). If you expose the control plane
          directly instead of through Caddy, also run <C>sudo firewall-cmd --permanent --add-port=4101/tcp</C>.
        </P>
        <DocCode code={FIREWALLD_COMMANDS} />
      </>
    )}
    {kind === 'none' && (
      <P>
        No host firewall is enabled by default. Allow inbound TCP 80, TCP 443, and UDP 443 wherever you filter traffic
        (cloud security group, nftables, or an upstream firewall). Port 4101 only needs to be open if you expose the
        control plane without Caddy.
      </P>
    )}
    {notes}
  </>
);

const SelinuxNote: React.FC = () => (
  <>
    <H3>SELinux</H3>
    <P>
      Keep SELinux in enforcing mode; PulseGrid does not need it disabled. Docker CE starts with SELinux labelling
      turned off in the daemon by default, so the read-only <C>Caddyfile</C> bind mount works as-is. If you enabled{' '}
      <C>"selinux-enabled": true</C> in <C>/etc/docker/daemon.json</C>, label the file so containers may read it:
    </P>
    <DocCode code="sudo chcon -t container_file_t deploy/on-prem/Caddyfile" />
    <P>
      Denials show up in <C>sudo ausearch -m avc -ts recent</C>.
    </P>
  </>
);

const COMMON_TROUBLESHOOTING = (
  <>
    <li>
      <Strong>permission denied while trying to connect to the Docker daemon socket</Strong> — your shell started
      before you were added to the <C>docker</C> group. Log out and back in, or run <C>newgrp docker</C>.
    </li>
    <li>
      <Strong>docker: 'compose' is not a docker command</Strong> — the Compose v2 plugin is missing. Re-run the
      install step; <C>docker compose version</C> must print v2.x.
    </li>
    <li>
      <Strong>Bind for 0.0.0.0:80 failed: port is already allocated</Strong> — another web server owns the port. Find
      it with <C>sudo ss -ltnp 'sport = :80 or sport = :443'</C> and stop it.
    </li>
    <li>
      <Strong>A container stays unhealthy</Strong> — read its logs: <C>{`${COMPOSE} logs pulsegrid-control-plane`}</C>.
    </li>
    <li>
      <Strong>Image pull denied / not found</Strong> — build the images locally; see{' '}
      <DocLink to="docker-compose">Docker Compose → If the images cannot be pulled</DocLink>.
    </li>
  </>
);

function makeDistroPage(spec: DistroSpec): DocPageDef {
  const Body: React.FC = () => (
    <>
      <P>
        Supported releases: {spec.versions}. The steps take about ten minutes on a fresh server and end with PulseGrid
        running behind HTTPS.
      </P>

      <H2>Requirements</H2>
      <DocTable
        head={['', 'Minimum', 'Notes']}
        rows={[
          ['CPU / memory', '2 vCPU, 4 GB RAM', 'Add 4 vCPU / 6 GB for the local AI profile, 5 vCPU / 5 GB for the storage profile.'],
          ['Disk', '20 GB free', 'Telemetry, images, and certificates live under /var/lib/docker.'],
          ['Network', 'Inbound 80 + 443', 'Or 4101 if you expose the control plane without the Caddy proxy.'],
          ['Access', 'A user with sudo', 'Commands below use sudo; run them as root if sudo is not installed.'],
        ]}
      />

      <H2 id="install-docker">1. Install Docker</H2>
      {spec.removeConflicts && (
        <>
          <P>Remove distribution packages that conflict with Docker CE (safe to run if none are installed):</P>
          <DocCode code={spec.removeConflicts} />
        </>
      )}
      {typeof spec.dockerInstall === 'string' ? (
        <DocCode code={spec.dockerInstall} />
      ) : (
        <CodeTabs syncKey={`${spec.slug}-release`} tabs={spec.dockerInstall} />
      )}
      {spec.dockerNotes}
      <P>Start Docker now and on every boot, and let your user run it without sudo:</P>
      <DocCode code={spec.enableDocker} />
      <P>Check that both the engine and the Compose plugin work:</P>
      <DocCode
        code={`
docker version
docker compose version
docker run --rm hello-world`}
      />
      <FirewallSection kind={spec.firewall} notes={spec.firewallNotes} />
      {spec.selinux && <SelinuxNote />}

      <H2 id="install-pulsegrid">2. Install PulseGrid</H2>
      <P>Install git (and the few tools the setup script uses):</P>
      <DocCode code={spec.prerequisites} />
      <P>
        Clone the repository and run the setup script. With <C>--domain</C>, point an A record at this server first —
        see <DocLink to="on-prem-https">Domain &amp; automatic HTTPS</DocLink>.
      </P>
      <DocCode code={CLONE_AND_SETUP} />
      <P>
        The script prints the console URL and the owner login (<C>admin@pulsegrid.io</C> plus a generated password).
        Prefer to manage the environment file yourself? Use{' '}
        <DocLink to="docker-compose">plain docker compose</DocLink> instead.
      </P>

      <H2 id="verify">3. Verify</H2>
      <DocCode code={VERIFY_COMMANDS} />
      <P>
        If you run the control plane with port 4101 published (for example without Caddy, or from source), check it
        directly with <C>curl http://localhost:4101/api/health</C>. Then open the console in a browser, sign in, and
        continue with the <DocLink to="linux-agent">Linux agent</DocLink> or an{' '}
        <DocLink to="nodejs">app integration</DocLink>.
      </P>

      <H2>Uninstall</H2>
      <P>Remove PulseGrid and all of its data:</P>
      <DocCode
        code={`
cd pulsegrid
${COMPOSE} down -v      # containers + volumes (telemetry, users, certificates)
cd .. && rm -rf pulsegrid`}
      />
      <P>Optionally remove Docker as well:</P>
      <DocCode code={spec.uninstallDocker} />

      <H2>Troubleshooting</H2>
      <UL>
        {COMMON_TROUBLESHOOTING}
        {spec.troubleshooting}
      </UL>
    </>
  );
  Body.displayName = `DistroPage(${spec.slug})`;

  return {
    slug: spec.slug,
    title: spec.title,
    navTitle: spec.navTitle,
    group: 'install',
    description: spec.description,
    keywords: spec.keywords,
    body: Body,
  };
}

/* -------------------------------------------------------------------------- */
/* Per-distro specs                                                            */
/* -------------------------------------------------------------------------- */

const APT_ENABLE = `
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
newgrp docker        # or log out and back in`;

const DNF_ENABLE = APT_ENABLE;

const DOCKER_CE_PACKAGES = 'docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin';

const ubuntu = makeDistroPage({
  slug: 'ubuntu',
  title: 'Install on Ubuntu',
  navTitle: 'Ubuntu',
  description: 'Docker from Docker\u2019s official apt repository, ufw, and PulseGrid on Ubuntu 22.04 / 24.04 LTS.',
  keywords: ['ubuntu', 'apt', 'jammy', 'noble', '22.04', '24.04', 'lts', 'ufw', 'deb', 'canonical', 'linux mint', 'pop os'],
  versions: (
    <>
      Ubuntu <Strong>22.04 LTS</Strong> (Jammy) and <Strong>24.04 LTS</Strong> (Noble), x86_64 and arm64
    </>
  ),
  removeConflicts: `for pkg in docker.io docker-doc docker-compose docker-compose-v2 podman-docker containerd runc; do sudo apt-get remove -y $pkg; done`,
  dockerInstall: `
sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \\
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "\${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" \\
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update
sudo apt-get install -y ${DOCKER_CE_PACKAGES}`,
  dockerNotes: (
    <P>
      Avoid the <C>docker.io</C> package and the Docker snap: the snap confines file access and the distro package
      often lacks the Compose v2 plugin.
    </P>
  ),
  enableDocker: APT_ENABLE,
  firewall: 'ufw',
  prerequisites: 'sudo apt-get install -y git curl openssl',
  uninstallDocker: `
sudo apt-get purge -y ${DOCKER_CE_PACKAGES} docker-ce-rootless-extras
sudo rm -rf /var/lib/docker /var/lib/containerd
sudo rm -f /etc/apt/sources.list.d/docker.list /etc/apt/keyrings/docker.asc`,
  troubleshooting: (
    <li>
      <Strong>E: Package 'docker-ce' has no installation candidate</Strong> — the repository line is wrong for your
      release. Check <C>cat /etc/apt/sources.list.d/docker.list</C>; on Ubuntu derivatives (Mint, Pop!_OS) the
      codename must be the Ubuntu base, which <C>UBUNTU_CODENAME</C> provides.
    </li>
  ),
});

const debian = makeDistroPage({
  slug: 'debian',
  title: 'Install on Debian',
  navTitle: 'Debian',
  description: 'Docker from Docker\u2019s official apt repository and PulseGrid on Debian 12 (Bookworm).',
  keywords: ['debian', 'apt', 'bookworm', 'debian 12', 'trixie', 'bullseye', 'deb', 'raspberry pi os'],
  versions: (
    <>
      <Strong>Debian 12</Strong> (Bookworm), x86_64 and arm64. Debian 11 and 13 use the same steps.
    </>
  ),
  removeConflicts: `for pkg in docker.io docker-doc docker-compose podman-docker containerd runc; do sudo apt-get remove -y $pkg; done`,
  dockerInstall: `
sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \\
https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \\
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update
sudo apt-get install -y ${DOCKER_CE_PACKAGES}`,
  dockerNotes: (
    <P>
      A minimal Debian install may not have <C>sudo</C>. Install it as root with <C>apt-get install -y sudo</C> and
      add your user with <C>usermod -aG sudo youruser</C>, or run the commands as root without <C>sudo</C>.
    </P>
  ),
  enableDocker: APT_ENABLE,
  firewall: 'none',
  firewallNotes: (
    <P>
      If you use ufw on Debian (<C>sudo apt-get install -y ufw</C>), allow the same ports:{' '}
      <C>sudo ufw allow OpenSSH &amp;&amp; sudo ufw allow 80/tcp &amp;&amp; sudo ufw allow 443</C>.
    </P>
  ),
  prerequisites: 'sudo apt-get install -y git curl openssl',
  uninstallDocker: `
sudo apt-get purge -y ${DOCKER_CE_PACKAGES} docker-ce-rootless-extras
sudo rm -rf /var/lib/docker /var/lib/containerd
sudo rm -f /etc/apt/sources.list.d/docker.list /etc/apt/keyrings/docker.asc`,
});

const rhel = makeDistroPage({
  slug: 'rhel',
  title: 'Install on RHEL, Rocky Linux & AlmaLinux',
  navTitle: 'RHEL / Rocky / Alma',
  description: 'Docker CE via dnf, firewalld, SELinux notes, and PulseGrid on RHEL 9, Rocky Linux 9, and AlmaLinux 9.',
  keywords: ['rhel', 'red hat', 'redhat', 'rocky', 'rocky linux', 'alma', 'almalinux', 'centos', 'centos stream', 'oracle linux', 'yum', 'dnf', 'rpm', 'firewalld', 'selinux', 'el9', 'el8'],
  versions: (
    <>
      <Strong>Red Hat Enterprise Linux 9</Strong>, <Strong>Rocky Linux 9</Strong>, and <Strong>AlmaLinux 9</Strong>{' '}
      (x86_64 and aarch64). EL8 releases follow the same steps.
    </>
  ),
  removeConflicts: `
sudo dnf remove -y docker docker-client docker-client-latest docker-common docker-latest \\
  docker-latest-logrotate docker-logrotate docker-engine podman runc`,
  dockerInstall: [
    {
      label: 'RHEL 9',
      code: `
sudo dnf -y install dnf-plugins-core
sudo dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
sudo dnf install -y ${DOCKER_CE_PACKAGES}`,
    },
    {
      label: 'Rocky Linux 9 / AlmaLinux 9',
      code: `
sudo dnf -y install dnf-plugins-core
sudo dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
sudo dnf install -y ${DOCKER_CE_PACKAGES}`,
    },
  ],
  dockerNotes: (
    <P>
      When dnf asks to import Docker's GPG key, check that the fingerprint is{' '}
      <C>060A 61C5 1B55 8A7F 742B 77AA C52F EB6B 621E 9F35</C> and accept. Removing <C>podman</C> is required because
      the <C>podman-docker</C> shim and <C>runc</C> conflict with Docker CE's packages.
    </P>
  ),
  enableDocker: DNF_ENABLE,
  firewall: 'firewalld',
  selinux: true,
  prerequisites: 'sudo dnf install -y git curl openssl',
  uninstallDocker: `
sudo dnf remove -y ${DOCKER_CE_PACKAGES} docker-ce-rootless-extras
sudo rm -rf /var/lib/docker /var/lib/containerd
sudo rm -f /etc/yum.repos.d/docker-ce.repo`,
  troubleshooting: (
    <>
      <li>
        <Strong>package runc conflicts with containerd.io</Strong> — run the conflict-removal step above, then retry.
      </li>
      <li>
        <Strong>RHEL: no packages available</Strong> — the system must be registered (<C>sudo subscription-manager status</C>)
        so base dependencies such as <C>container-selinux</C> resolve.
      </li>
    </>
  ),
});

const fedora = makeDistroPage({
  slug: 'fedora',
  title: 'Install on Fedora',
  navTitle: 'Fedora',
  description: 'Docker CE from Docker\u2019s Fedora repository (dnf5 and dnf4), firewalld, and PulseGrid.',
  keywords: ['fedora', 'dnf', 'dnf5', 'rpm', 'firewalld', 'selinux', 'moby', 'fedora server', 'workstation'],
  versions: (
    <>
      the two currently supported <Strong>Fedora</Strong> releases (Fedora 41 and newer use dnf5; older releases use
      dnf4)
    </>
  ),
  removeConflicts: `
sudo dnf remove -y docker docker-client docker-client-latest docker-common docker-latest \\
  docker-latest-logrotate docker-logrotate docker-selinux docker-engine-selinux docker-engine \\
  moby-engine podman-docker`,
  dockerInstall: [
    {
      label: 'Fedora 41+ (dnf5)',
      code: `
sudo dnf -y install dnf-plugins-core
sudo dnf config-manager addrepo --from-repofile=https://download.docker.com/linux/fedora/docker-ce.repo
sudo dnf install -y ${DOCKER_CE_PACKAGES}`,
    },
    {
      label: 'Fedora 40 and older (dnf4)',
      code: `
sudo dnf -y install dnf-plugins-core
sudo dnf config-manager --add-repo https://download.docker.com/linux/fedora/docker-ce.repo
sudo dnf install -y ${DOCKER_CE_PACKAGES}`,
    },
  ],
  dockerNotes: (
    <P>
      Fedora also packages Docker as <C>moby-engine</C> with <C>docker-compose</C>; that works too, but Docker CE gets
      updates sooner. Pick one — they conflict.
    </P>
  ),
  enableDocker: DNF_ENABLE,
  firewall: 'firewalld',
  firewallNotes: (
    <P>
      Fedora Workstation uses the <C>FedoraWorkstation</C> zone, which already allows high ports but not 80/443; the
      commands above add them to the default zone.
    </P>
  ),
  selinux: true,
  prerequisites: 'sudo dnf install -y git curl openssl',
  uninstallDocker: `
sudo dnf remove -y ${DOCKER_CE_PACKAGES} docker-ce-rootless-extras
sudo rm -rf /var/lib/docker /var/lib/containerd
sudo rm -f /etc/yum.repos.d/docker-ce.repo`,
  troubleshooting: (
    <li>
      <Strong>Unknown argument "--add-repo" for command "config-manager"</Strong> — you are on dnf5; use the{' '}
      <C>addrepo --from-repofile=</C> form from the Fedora 41+ tab.
    </li>
  ),
});

const amazonLinux = makeDistroPage({
  slug: 'amazon-linux',
  title: 'Install on Amazon Linux 2023',
  navTitle: 'Amazon Linux',
  description: 'Docker from the Amazon Linux repositories, the Compose v2 plugin, security groups, and PulseGrid on AL2023.',
  keywords: ['amazon linux', 'al2023', 'aws', 'ec2', 'amazon', 'dnf', 'yum', 'rpm', 'security group', 'graviton'],
  versions: (
    <>
      <Strong>Amazon Linux 2023</Strong> on x86_64 and Graviton (aarch64) EC2 instances. t3.medium / t4g.medium or
      larger.
    </>
  ),
  dockerInstall: `
sudo dnf install -y docker

# Amazon Linux does not package the Compose v2 plugin: install the binary from GitHub.
# Check https://github.com/docker/compose/releases for the latest version.
COMPOSE_VERSION=v2.32.4
sudo mkdir -p /usr/local/lib/docker/cli-plugins
sudo curl -fsSL "https://github.com/docker/compose/releases/download/\${COMPOSE_VERSION}/docker-compose-linux-$(uname -m)" \\
  -o /usr/local/lib/docker/cli-plugins/docker-compose
sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose`,
  dockerNotes: (
    <P>
      <C>$(uname -m)</C> resolves to <C>x86_64</C> or <C>aarch64</C>, matching the release asset names. Docker's own
      CentOS/RHEL repositories are not supported on Amazon Linux — use the Amazon package.
    </P>
  ),
  enableDocker: `
sudo systemctl enable --now docker
sudo usermod -aG docker ec2-user
newgrp docker        # or reconnect your SSH session`,
  firewall: 'none',
  firewallNotes: (
    <P>
      On EC2 the filter is the instance's <Strong>security group</Strong>: add inbound rules for TCP 80, TCP 443, and
      UDP 443 from <C>0.0.0.0/0</C> (and <C>::/0</C> for IPv6). Keep SSH (22) restricted to your IP. An Elastic IP
      keeps the address stable for your DNS record.
    </P>
  ),
  prerequisites: 'sudo dnf install -y git openssl',
  uninstallDocker: `
sudo systemctl disable --now docker
sudo dnf remove -y docker
sudo rm -f /usr/local/lib/docker/cli-plugins/docker-compose
sudo rm -rf /var/lib/docker`,
  troubleshooting: (
    <li>
      <Strong>Instance becomes unresponsive</Strong> — t2/t3.micro instances (1 GB) are too small. Use at least 4 GB
      RAM, or add swap for testing.
    </li>
  ),
});

const suse = makeDistroPage({
  slug: 'suse',
  title: 'Install on SUSE (SLES 15 / openSUSE Leap)',
  navTitle: 'SUSE',
  description: 'Docker via zypper, the SLES Containers Module, firewalld, and PulseGrid on SLES 15 and openSUSE Leap.',
  keywords: ['suse', 'sles', 'sle', 'opensuse', 'leap', 'tumbleweed', 'zypper', 'rpm', 'firewalld', 'suseconnect', 'micro'],
  versions: (
    <>
      <Strong>SUSE Linux Enterprise Server 15</Strong> (SP5 or newer) and <Strong>openSUSE Leap 15.5+</Strong>.
      openSUSE Tumbleweed uses the Leap steps.
    </>
  ),
  dockerInstall: [
    {
      label: 'SLES 15',
      code: `
# Docker ships in the Containers Module; list modules to find the exact name for your SP
sudo SUSEConnect --list-extensions | grep -i containers
sudo SUSEConnect -p sle-module-containers/15.6/$(uname -m)    # adjust 15.6 to your service pack

sudo zypper refresh
sudo zypper install -y docker docker-compose`,
    },
    {
      label: 'openSUSE Leap',
      code: `
sudo zypper refresh
sudo zypper install -y docker docker-compose`,
    },
  ],
  dockerNotes: (
    <P>
      Check <C>docker compose version</C> after the next step. If your SLES subscription does not provide{' '}
      <C>docker-compose</C>, install the plugin binary exactly as on the{' '}
      <DocLink to="amazon-linux">Amazon Linux page</DocLink> (into <C>/usr/local/lib/docker/cli-plugins</C>).
    </P>
  ),
  enableDocker: DNF_ENABLE,
  firewall: 'firewalld',
  firewallNotes: (
    <P>
      SUSE uses AppArmor rather than SELinux by default; Docker's default AppArmor profile works with PulseGrid
      unchanged.
    </P>
  ),
  prerequisites: 'sudo zypper install -y git curl openssl',
  uninstallDocker: `
sudo systemctl disable --now docker
sudo zypper remove -y docker docker-compose
sudo rm -rf /var/lib/docker`,
});

const arch = makeDistroPage({
  slug: 'arch',
  title: 'Install on Arch Linux',
  navTitle: 'Arch Linux',
  description: 'Docker and the Compose plugin from the Arch repositories with pacman, then PulseGrid.',
  keywords: ['arch', 'arch linux', 'archlinux', 'pacman', 'manjaro', 'endeavouros', 'rolling'],
  versions: (
    <>
      current <Strong>Arch Linux</Strong> (rolling). Manjaro and EndeavourOS work the same way.
    </>
  ),
  dockerInstall: `sudo pacman -Syu --needed docker docker-compose`,
  dockerNotes: (
    <P>
      Arch's <C>docker-compose</C> package installs the v2 CLI plugin, so <C>docker compose</C> works out of the box.
    </P>
  ),
  enableDocker: `
sudo systemctl enable --now docker.service
sudo usermod -aG docker "$USER"
newgrp docker        # or log out and back in`,
  firewall: 'none',
  firewallNotes: (
    <P>
      If you run ufw or firewalld on Arch, use the same commands as the <DocLink to="ubuntu">Ubuntu</DocLink> or{' '}
      <DocLink to="rhel">RHEL</DocLink> pages.
    </P>
  ),
  prerequisites: 'sudo pacman -S --needed git curl openssl',
  uninstallDocker: `
sudo systemctl disable --now docker.service docker.socket
sudo pacman -Rns docker docker-compose
sudo rm -rf /var/lib/docker /var/lib/containerd`,
  troubleshooting: (
    <li>
      <Strong>failed to start daemon / iptables or bridge module errors after an upgrade</Strong> — the running kernel
      no longer matches the installed modules. Reboot after kernel updates, then start Docker again.
    </li>
  ),
});

const alpine = makeDistroPage({
  slug: 'alpine',
  title: 'Install on Alpine Linux',
  navTitle: 'Alpine Linux',
  description: 'Docker and the Compose plugin from the Alpine community repository, OpenRC, and PulseGrid.',
  keywords: ['alpine', 'apk', 'openrc', 'musl', 'rc-update', 'lightweight'],
  versions: (
    <>
      <Strong>Alpine Linux 3.19</Strong> and newer, x86_64 and aarch64
    </>
  ),
  dockerInstall: `
# Docker lives in the "community" repository; make sure it is enabled
grep -n community /etc/apk/repositories     # uncomment the matching line if it starts with "#"

sudo apk update
sudo apk add docker docker-cli-compose`,
  dockerNotes: (
    <P>
      Alpine does not ship <C>sudo</C> by default. Run these commands as root, or install it with{' '}
      <C>apk add sudo</C> (or use <C>doas</C>).
    </P>
  ),
  enableDocker: `
sudo rc-update add docker default
sudo service docker start
sudo addgroup "$USER" docker
newgrp docker        # or log out and back in`,
  firewall: 'none',
  firewallNotes: (
    <P>
      If you manage iptables with <C>awall</C> or your own rules, allow TCP 80, TCP 443, and UDP 443 inbound.
    </P>
  ),
  prerequisites: 'sudo apk add git bash curl openssl     # setup-onprem.sh is a bash script',
  uninstallDocker: `
sudo service docker stop
sudo rc-update del docker default
sudo apk del docker docker-cli-compose
sudo rm -rf /var/lib/docker`,
  troubleshooting: (
    <li>
      <Strong>/usr/bin/env: 'bash': No such file or directory</Strong> — install bash (<C>apk add bash</C>); the setup
      script requires it.
    </li>
  ),
});

export const distroPages: DocPageDef[] = [ubuntu, debian, rhel, fedora, amazonLinux, suse, arch, alpine];
