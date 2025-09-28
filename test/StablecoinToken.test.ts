import { expect } from "chai";
import { ethers } from "hardhat";
import { StablecoinToken } from "../typechain-types"; // Fixed: StablecoinToken not StableCoinToken
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers"; // Fixed: Updated import for ethers v6

describe("StablecoinToken", function () {
  let stablecoin: StablecoinToken;
  let admin: HardhatEthersSigner; // Fixed: Updated signer type
  let minter: HardhatEthersSigner;
  let burner: HardhatEthersSigner;
  let pauser: HardhatEthersSigner;
  let user1: HardhatEthersSigner;
  let user2: HardhatEthersSigner;

  const TOKEN_NAME = "USD Stablecoin";
  const TOKEN_SYMBOL = "USDS";
  const MINT_AMOUNT = ethers.parseEther("1000"); // Fixed: ethers.parseEther instead of ethers.utils.parseEther
  const BURN_AMOUNT = ethers.parseEther("500");

  beforeEach(async function () {
    [admin, minter, burner, pauser, user1, user2] = await ethers.getSigners();

    const StablecoinToken = await ethers.getContractFactory("StablecoinToken");
    stablecoin = await StablecoinToken.deploy(TOKEN_NAME, TOKEN_SYMBOL, admin.address);
    await stablecoin.waitForDeployment(); // Fixed: waitForDeployment() instead of deployed()

    // Grant roles for testing
    const MINTER_ROLE = await stablecoin.MINTER_ROLE();
    const BURNER_ROLE = await stablecoin.BURNER_ROLE();
    const PAUSER_ROLE = await stablecoin.PAUSER_ROLE();

    await stablecoin.connect(admin).grantRole(MINTER_ROLE, minter.address);
    await stablecoin.connect(admin).grantRole(BURNER_ROLE, burner.address);
    await stablecoin.connect(admin).grantRole(PAUSER_ROLE, pauser.address);
  });

  describe("Deployment", function () {
    it("Should set the correct name and symbol", async function () {
      expect(await stablecoin.name()).to.equal(TOKEN_NAME);
      expect(await stablecoin.symbol()).to.equal(TOKEN_SYMBOL);
    });

    it("Should set the correct decimals", async function () {
      expect(await stablecoin.decimals()).to.equal(18);
    });

    it("Should grant admin role to deployer", async function () {
      const DEFAULT_ADMIN_ROLE = await stablecoin.DEFAULT_ADMIN_ROLE();
      expect(await stablecoin.hasRole(DEFAULT_ADMIN_ROLE, admin.address)).to.be.true;
    });

    it("Should start with zero total supply", async function () {
      expect(await stablecoin.totalSupply()).to.equal(0);
    });
  });

  describe("Minting", function () {
    it("Should allow minter to mint tokens", async function () {
      await expect(stablecoin.connect(minter).mint(user1.address, MINT_AMOUNT))
        .to.emit(stablecoin, "Transfer")
        .withArgs(ethers.ZeroAddress, user1.address, MINT_AMOUNT) // Fixed: ethers.ZeroAddress instead of ethers.constants.AddressZero
        .and.to.emit(stablecoin, "TokensMinted")
        .withArgs(user1.address, MINT_AMOUNT, minter.address);

      expect(await stablecoin.balanceOf(user1.address)).to.equal(MINT_AMOUNT);
      expect(await stablecoin.totalSupply()).to.equal(MINT_AMOUNT);
    });

    it("Should revert when non-minter tries to mint", async function () {
      await expect(stablecoin.connect(user1).mint(user2.address, MINT_AMOUNT))
        .to.be.revertedWithCustomError(stablecoin, "AccessControlUnauthorizedAccount");
    });

    it("Should revert when minting to zero address", async function () {
      await expect(stablecoin.connect(minter).mint(ethers.ZeroAddress, MINT_AMOUNT))
        .to.be.revertedWithCustomError(stablecoin, "MintToZeroAddress");
    });

    it("Should revert when minting zero amount", async function () {
      await expect(stablecoin.connect(minter).mint(user1.address, 0))
        .to.be.revertedWithCustomError(stablecoin, "MintAmountZero");
    });

    it("Should not allow minting when paused", async function () {
      await stablecoin.connect(pauser).pause();
      await expect(stablecoin.connect(minter).mint(user1.address, MINT_AMOUNT))
        .to.be.revertedWithCustomError(stablecoin, "EnforcedPause");
    });
  });

  describe("Burning", function () {
    beforeEach(async function () {
      // Mint tokens to user1 for burning tests
      await stablecoin.connect(minter).mint(user1.address, MINT_AMOUNT);
    });

    it("Should allow burner to burn tokens", async function () {
      await expect(stablecoin.connect(burner).systemBurn(user1.address, BURN_AMOUNT))
        .to.emit(stablecoin, "Transfer")
        .withArgs(user1.address, ethers.ZeroAddress, BURN_AMOUNT)
        .and.to.emit(stablecoin, "TokensBurned")
        .withArgs(user1.address, BURN_AMOUNT, burner.address);

      expect(await stablecoin.balanceOf(user1.address)).to.equal(MINT_AMOUNT - BURN_AMOUNT);
      expect(await stablecoin.totalSupply()).to.equal(MINT_AMOUNT - BURN_AMOUNT);
    });

    it("Should revert when non-burner tries to burn", async function () {
      await expect(stablecoin.connect(user1).systemBurn(user1.address, BURN_AMOUNT))
        .to.be.revertedWithCustomError(stablecoin, "AccessControlUnauthorizedAccount");
    });

    it("Should revert when burning from zero address", async function () {
      await expect(stablecoin.connect(burner).systemBurn(ethers.ZeroAddress, BURN_AMOUNT))
        .to.be.revertedWithCustomError(stablecoin, "BurnFromZeroAddress");
    });

    it("Should revert when burning zero amount", async function () {
      await expect(stablecoin.connect(burner).systemBurn(user1.address, 0))
        .to.be.revertedWithCustomError(stablecoin, "BurnAmountZero");
    });

    it("Should revert when burning more than balance", async function () {
      const excessiveAmount = MINT_AMOUNT + ethers.parseEther("1");
      await expect(stablecoin.connect(burner).systemBurn(user1.address, excessiveAmount))
        .to.be.revertedWithCustomError(stablecoin, "InsufficientBalance");
    });

    it("Should not allow burning when paused", async function () {
      await stablecoin.connect(pauser).pause();
      await expect(stablecoin.connect(burner).systemBurn(user1.address, BURN_AMOUNT))
        .to.be.revertedWithCustomError(stablecoin, "EnforcedPause");
    });
  });

  describe("Pausable Functionality", function () {
    it("Should allow pauser to pause the contract", async function () {
      await expect(stablecoin.connect(pauser).pause())
        .to.emit(stablecoin, "Paused")
        .withArgs(pauser.address)
        .and.to.emit(stablecoin, "EmergencyPause")
        .withArgs(pauser.address);

      expect(await stablecoin.paused()).to.be.true;
    });

    it("Should allow pauser to unpause the contract", async function () {
      await stablecoin.connect(pauser).pause();
      
      await expect(stablecoin.connect(pauser).unpause())
        .to.emit(stablecoin, "Unpaused")
        .withArgs(pauser.address)
        .and.to.emit(stablecoin, "EmergencyUnpause")
        .withArgs(pauser.address);

      expect(await stablecoin.paused()).to.be.false;
    });

    it("Should revert when non-pauser tries to pause", async function () {
      await expect(stablecoin.connect(user1).pause())
        .to.be.revertedWithCustomError(stablecoin, "AccessControlUnauthorizedAccount");
    });

    it("Should block transfers when paused", async function () {
      await stablecoin.connect(minter).mint(user1.address, MINT_AMOUNT);
      await stablecoin.connect(pauser).pause();

      await expect(stablecoin.connect(user1).transfer(user2.address, BURN_AMOUNT))
        .to.be.revertedWithCustomError(stablecoin, "EnforcedPause");
    });
  });

  describe("Role Management", function () {
    it("Should correctly identify role holders", async function () {
      expect(await stablecoin.isMinter(minter.address)).to.be.true;
      expect(await stablecoin.isBurner(burner.address)).to.be.true;
      expect(await stablecoin.isPauser(pauser.address)).to.be.true;
      expect(await stablecoin.isMinter(user1.address)).to.be.false;
    });

    it("Should allow admin to grant and revoke roles", async function () {
      const MINTER_ROLE = await stablecoin.MINTER_ROLE();
      
      await stablecoin.connect(admin).grantRole(MINTER_ROLE, user1.address);
      expect(await stablecoin.isMinter(user1.address)).to.be.true;

      await stablecoin.connect(admin).revokeRole(MINTER_ROLE, user1.address);
      expect(await stablecoin.isMinter(user1.address)).to.be.false;
    });
  });

  describe("ERC-20 Compliance", function () {
    beforeEach(async function () {
      await stablecoin.connect(minter).mint(user1.address, MINT_AMOUNT);
    });

    it("Should support standard ERC-20 transfers", async function () {
      await expect(stablecoin.connect(user1).transfer(user2.address, BURN_AMOUNT))
        .to.emit(stablecoin, "Transfer")
        .withArgs(user1.address, user2.address, BURN_AMOUNT);

      expect(await stablecoin.balanceOf(user1.address)).to.equal(MINT_AMOUNT - BURN_AMOUNT);
      expect(await stablecoin.balanceOf(user2.address)).to.equal(BURN_AMOUNT);
    });

    it("Should support allowance mechanism", async function () {
      await stablecoin.connect(user1).approve(user2.address, BURN_AMOUNT);
      expect(await stablecoin.allowance(user1.address, user2.address)).to.equal(BURN_AMOUNT);

      await stablecoin.connect(user2).transferFrom(user1.address, user2.address, BURN_AMOUNT);
      expect(await stablecoin.balanceOf(user2.address)).to.equal(BURN_AMOUNT);
    });
  });
});
