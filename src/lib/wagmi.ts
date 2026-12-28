import { createConfig, http } from "wagmi";
import { arbitrum, base, bsc } from "wagmi/chains";
import { injected } from "wagmi/connectors";

export const wagmiConfig = createConfig({
  chains: [bsc, base, arbitrum],
  connectors: [injected()],
  transports: { [bsc.id]: http(), [base.id]: http(), [arbitrum.id]: http() },
  ssr: true,
});
