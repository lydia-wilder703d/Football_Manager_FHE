pragma solidity ^0.8.24;
import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract FootballManagerFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    // Custom errors
    error NotOwner();
    error NotProvider();
    error Paused();
    error InvalidState();
    error TooFrequent();
    error BatchClosed();
    error BatchFull();
    error InvalidBatch();
    error StaleVersion();
    error InvalidRequest();

    // Events
    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event Paused();
    event Unpaused();
    event CooldownUpdated(uint256 newCooldown);
    event BatchOpened(uint256 indexed batchId, address indexed opener);
    event BatchClosed(uint256 indexed batchId, address indexed closer);
    event TacticSubmitted(
        address indexed manager,
        uint256 indexed batchId,
        bytes32 tacticCt,
        bytes32 potentialCt
    );
    event DecryptionRequested(
        uint256 indexed requestId,
        uint256 indexed batchId,
        bytes32 stateHash,
        address requester
    );
    event DecryptionComplete(
        uint256 indexed requestId,
        uint256 indexed batchId,
        uint256 aggregateScore,
        bool matchFlag
    );

    // State
    bool public paused;
    uint256 public constant MIN_INTERVAL = 5 seconds;
    uint256 public cooldownInterval = 10 seconds;
    uint256 public currentModelVersion = 1;
    uint256 public currentBatchId = 0;
    mapping(address => bool) public providers;
    mapping(address => uint256) public lastActionAt;
    mapping(uint256 => Batch) public batches;
    mapping(uint256 => DecryptionContext) public decryptionContexts;

    struct EncryptedTactic {
        euint32 tactic;
        euint32 potential;
    }
    struct Batch {
        bool active;
        uint256 modelVersion;
        uint256 numSubmissions;
        euint32 aggregateScore;
        ebool matchFlag;
        mapping(address => EncryptedTactic) submissions;
    }
    struct DecryptionContext {
        uint256 batchId;
        uint256 modelVersion;
        bytes32 stateHash;
        bool processed;
        address requester;
    }

    // Modifiers
    modifier onlyOwner() {
        if (msg.sender != owner()) revert NotOwner();
        _;
    }
    modifier onlyProvider() {
        if (!providers[msg.sender]) revert NotProvider();
        _;
    }
    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }
    modifier checkCooldown() {
        if (block.timestamp < lastActionAt[msg.sender] + cooldownInterval) {
            revert TooFrequent();
        }
        lastActionAt[msg.sender] = block.timestamp;
        _;
    }

    // Admin functions
    function addProvider(address provider) external onlyOwner {
        providers[provider] = true;
        emit ProviderAdded(provider);
    }
    function removeProvider(address provider) external onlyOwner {
        providers[provider] = false;
        emit ProviderRemoved(provider);
    }
    function pause() external onlyOwner whenNotPaused {
        paused = true;
        emit Paused();
    }
    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused();
    }
    function setCooldownInterval(uint256 newCooldown) external onlyOwner {
        if (newCooldown < MIN_INTERVAL) revert InvalidState();
        cooldownInterval = newCooldown;
        emit CooldownUpdated(newCooldown);
    }
    function openBatch() external onlyOwner whenNotPaused {
        currentBatchId++;
        Batch storage batch = batches[currentBatchId];
        batch.active = true;
        batch.modelVersion = currentModelVersion;
        batch.numSubmissions = 0;
        batch.aggregateScore = _initIfNeeded(euint32.wrap(0));
        batch.matchFlag = _initIfNeeded(ebool.wrap(false));
        emit BatchOpened(currentBatchId, msg.sender);
    }
    function closeBatch(uint256 batchId) external onlyOwner {
        Batch storage batch = batches[batchId];
        if (!batch.active) revert BatchClosed();
        batch.active = false;
        emit BatchClosed(batchId, msg.sender);
    }

    // Core encrypted logic
    function submitEncryptedTactic(
        uint256 batchId,
        euint32 encryptedTactic,
        euint32 encryptedPotential
    ) external onlyProvider whenNotPaused checkCooldown {
        Batch storage batch = batches[batchId];
        if (!batch.active) revert BatchClosed();
        if (batch.numSubmissions >= 10) revert BatchFull();

        _requireInitialized(encryptedTactic, "tactic");
        _requireInitialized(encryptedPotential, "potential");

        batch.submissions[msg.sender] = EncryptedTactic(encryptedTactic, encryptedPotential);
        batch.numSubmissions++;

        // Homomorphic aggregation: sum potentials and check tactic match
        batch.aggregateScore = FHE.add(batch.aggregateScore, encryptedPotential);
        ebool tacticMatch = FHE.eq(encryptedTactic, FHE.asEuint32(12345)); // Example tactic value
        batch.matchFlag = FHE.or(batch.matchFlag, tacticMatch);

        emit TacticSubmitted(
            msg.sender,
            batchId,
            FHE.toBytes32(encryptedTactic),
            FHE.toBytes32(encryptedPotential)
        );
    }

    // Decryption workflow
    function requestBatchDecryption(uint256 batchId) external whenNotPaused checkCooldown {
        Batch storage batch = batches[batchId];
        if (batch.numSubmissions == 0) revert InvalidBatch();

        bytes32[] memory cts = new bytes32[](2);
        cts[0] = FHE.toBytes32(batch.aggregateScore);
        cts[1] = FHE.toBytes32(batch.matchFlag);

        bytes32 stateHash = _hashCiphertexts(cts);
        uint256 requestId = FHE.requestDecryption(cts, this.onDecryptionComplete.selector);

        decryptionContexts[requestId] = DecryptionContext({
            batchId: batchId,
            modelVersion: batch.modelVersion,
            stateHash: stateHash,
            processed: false,
            requester: msg.sender
        });

        emit DecryptionRequested(requestId, batchId, stateHash, msg.sender);
    }

    // Callback
    function onDecryptionComplete(
        uint256 requestId,
        bytes memory cleartexts,
        bytes memory proof
    ) public {
        DecryptionContext storage context = decryptionContexts[requestId];
        if (context.processed) revert InvalidRequest();
        if (context.modelVersion != batches[context.batchId].modelVersion) revert StaleVersion();

        Batch storage batch = batches[context.batchId];
        bytes32[] memory cts = new bytes32[](2);
        cts[0] = FHE.toBytes32(batch.aggregateScore);
        cts[1] = FHE.toBytes32(batch.matchFlag);

        bytes32 currHash = _hashCiphertexts(cts);
        if (currHash != context.stateHash) revert InvalidState();

        // Verify proof and decode
        FHE.checkSignatures(requestId, cleartexts, proof);
        uint256 aggregateScore = abi.decode(cleartexts, (uint256));
        bool matchFlag = abi.decode(cleartexts[32:], (bool));

        context.processed = true;
        emit DecryptionComplete(requestId, context.batchId, aggregateScore, matchFlag);
    }

    // Internal helpers
    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }
    function _initIfNeeded(euint32 x) internal pure returns (euint32) {
        return FHE.isInitialized(x) ? x : FHE.asEuint32(0);
    }
    function _requireInitialized(euint32 x, string memory tag) internal pure {
        if (!FHE.isInitialized(x)) revert InvalidState();
    }
}