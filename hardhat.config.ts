import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import "dotenv/config";

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.20",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  networks: {
    hskMainnet: {
      url: process.env.HSK_RPC || "https://mainnet.hsk.xyz",
      chainId: 177,
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    },
  },
  etherscan: {
    apiKey: {
      hskMainnet: process.env.EXPLORER_API_KEY || "empty",
    },
    customChains: [
      {
        network: "hskMainnet",
        chainId: 177,
        urls: {
          apiURL: "https://hsk.blockscout.com/api",
          browserURL: "https://hsk.blockscout.com",
        },
      },
    ],
  },
};

export default config;
