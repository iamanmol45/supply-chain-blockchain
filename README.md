# 
# SupplyChain Ledger

### A Blockchain-Based Supply Chain Management System

**Powered by Hyperledger Fabric 2.5.16**

SupplyChain Ledger is a blockchain-based supply chain management system designed to improve transparency, traceability, and accountability across multiple stages of a product's journey.

The system uses Hyperledger Fabric to maintain a shared ledger of product registrations, ownership transfers, shipment updates, and delivery confirmations.

It involves three participating organizations: Manufacturer, Distributor, and Retailer. Each organization interacts with the system according to its assigned role.

---

## 1. Problem Statement

Traditional supply chain management systems often rely on centralized databases and manually maintained records.

This can create challenges such as:

- Limited visibility into product movement.
- Difficulty tracking product ownership.
- Inconsistent records between organizations.
- Lack of transparency in shipment activities.
- Difficulty verifying a product's journey.

SupplyChain Ledger addresses these challenges by introducing a permissioned blockchain network where participating organizations can record and verify supply chain transactions.

## 2. Project Objectives

- Provide transparent product tracking.
- Maintain a shared transaction history.
- Record product ownership transfers.
- Track shipment progress across organizations.
- Enable product verification.
- Implement organization-based access control.
- Demonstrate the practical application of Hyperledger Fabric in supply chain management.

## 3. Key Features

| Feature | Description |
|---|---|
| Product Registration | Manufacturer can register new products. |
| Product Tracking | Track products using unique product IDs. |
| Ownership Management | Record transfers between organizations. |
| Shipment Updates | Update shipment progress. |
| Delivery Confirmation | Retailer confirms final delivery. |
| Transaction History | Review recorded product activities. |
| Product Verification | Verify product information and history. |
| Role-Based Access | Separate access for Manufacturer, Distributor and Retailer. |
| Inventory Dashboard | View product information. |
| Analytics | Display available supply chain information and statistics. |

## 4. System Architecture

The application follows a three-layer architecture.

```text
             USER INTERFACE
          HTML / CSS / JavaScript
                    |
             NODE.JS BACKEND
              Express.js
                    |
          HYPERLEDGER FABRIC
                    |
          ---------------------
          |         |         |
        Org1      Org2      Org3
      Manufacturer Distributor Retailer
          |         |         |
          ---------------------
                    |
                mychannel
                    |
             supply-chain
                Chaincode
                    |
              Blockchain
                 Ledger
```

### Participating Organizations

| Organization | Role | Responsibility |
|---|---|---|
| Org1 | Manufacturer | Registers products and initiates transfers. |
| Org2 | Distributor | Receives products, updates shipment information and transfers products. |
| Org3 | Retailer | Receives products and confirms final delivery. |

### Hyperledger Fabric Configuration

| Component | Configuration |
|---|---|
| Fabric Version | 2.5.16 |
| Organization 1 | Manufacturer |
| Organization 2 | Distributor |
| Organization 3 | Retailer |
| Channel | `mychannel` |
| Chaincode | `supply-chain` |
| Smart Contract Language | Go |
| State Database | GoLevelDB |

## 5. Product Lifecycle Workflow

The application follows a product lifecycle involving three organizations.

### Stage 1: Manufacturer

- Logs into the Manufacturer dashboard.
- Registers a new product.
- Provides the required product information.
- Receives a unique product identification number.
- Records the initial product information on the blockchain.

### Stage 2: Distributor

- Logs into the Distributor dashboard.
- Accesses products transferred by the Manufacturer.
- Reviews product and shipment information.
- Updates shipment progress.
- Transfers the product to the Retailer.

### Stage 3: Retailer

- Logs into the Retailer dashboard.
- Reviews incoming product information.
- Confirms product delivery.
- Completes the product lifecycle.

### Stage 4: Product Verification

The system provides product verification and transaction history functionality.

Users can use the product identification number to review available product information and its recorded journey.

## 6. Technology Stack

### Blockchain
- Hyperledger Fabric 2.5.16
- Go Chaincode
- GoLevelDB

### Backend
- Node.js
- Express.js
- Hyperledger Fabric Gateway SDK
- REST APIs

### Frontend
- HTML5
- CSS3
- JavaScript
- Responsive dashboard interface

### Development Tools
- Git and GitHub
- Docker
- GitHub Codespaces
- Visual Studio Code
- Postman

## 7. Project Structure

```text
supply-chain-blockchain/
│
├── chaincode/
│   └── supply_chain.go
│
├── backend/
│   ├── controllers/
│   ├── routes/
│   ├── middleware/
│   ├── services/
│   ├── tests/
│   └── package.json
│
├── frontend/
│   ├── index.html
│   ├── styles.css
│   ├── config.js
│   ├── app.js
│   └── server.js
│
├── start.sh
├── stop.sh
├── README.md
└── .gitignore
```

*The directory structure is illustrative. Refer to the repository for the exact implementation.*

## 8. Prerequisites

Before running the project, make sure you have:

- Git
- Docker and Docker Compose
- Node.js and npm
- Go
- Hyperledger Fabric binaries and Docker images
- Fabric network configuration and organization identities

The project is designed for local development and testing.

## 9. Installation and Setup

### Step 1: Clone the Repository

```bash
git clone https://github.com/YOUR_USERNAME/supply-chain-blockchain.git
```

### Step 2: Navigate to the Project

```bash
cd supply-chain-blockchain
```

### Step 3: Install Backend Dependencies

```bash
npm --prefix backend install
```

### Step 4: Configure the Environment

Configure the required Fabric connection settings, organization identities, certificates and backend environment variables.

Keep sensitive credentials and private keys outside Git.

## 10. Running the Application

The application is intended to run locally.

If the root startup scripts are available and configured:

### Start the Entire Application

```bash
chmod +x start.sh stop.sh
./start.sh
```

### Access the Application

- Frontend: `http://localhost:5500`
- Backend: `http://localhost:3000`

### Stop the Application

```bash
./stop.sh
```

**Note:** Startup scripts should reuse the existing Fabric network, channel, chaincode and ledger data. They must not reset or delete blockchain data.

## 11. Backend and API Layer

The Node.js and Express backend acts as the communication layer between the frontend and Hyperledger Fabric.

Its responsibilities include:

- Handling frontend requests.
- Managing authenticated sessions.
- Applying organization-based authorization.
- Communicating with Fabric through the Gateway SDK.
- Submitting and evaluating chaincode transactions.
- Returning product and transaction information.

The backend includes product operations, inventory-related functionality, analytics, audit information, QR-related functionality and public verification routes.

For exact endpoint names and request formats, refer to the backend route implementations.

## 12. Smart Contract and Blockchain

The smart contract is implemented in Go.

It manages the business logic associated with product records and supply chain transactions.

The blockchain ledger maintains the recorded state of products and their transaction history.

Hyperledger Fabric provides a permissioned network in which participating organizations interact according to the network's endorsement and access-control policies.

## 13. Security Considerations

- Organization-based access control.
- Authenticated application sessions.
- Protected product operations.
- CSRF protection for applicable requests.
- Fabric identity-based transaction submission.
- Public verification designed to expose only permitted information.
- Sensitive configuration and credentials should not be committed to GitHub.

## 14. Testing

Testing areas include:

- Go chaincode compilation and tests.
- Backend functionality.
- Authentication and session handling.
- Frontend JavaScript syntax.
- Product workflow interface.
- Inventory and audit interface.
- Product verification.
- QR-related interactions.

Run the relevant tests from their respective project directories and refer to the actual test output when reporting results.

## 15. Current Limitations

- The project is designed for local development and demonstration.
- Physical camera-based QR scanning may depend on browser and device permissions.
- Fabric network availability depends on the local Docker environment.
- The system requires valid organization identities and Fabric configuration.
- The application is not currently presented as a production deployment.

## 16. Future Scope

Potential improvements include:

- Integration with IoT-based shipment monitoring.
- Automated shipment status updates.
- Advanced supply chain analytics.
- Integration with external logistics systems.
- Improved product verification capabilities.
- Deployment to production-grade infrastructure.

## 17. Demo Workflow

The recommended demonstration sequence is:

1. Login as Manufacturer.
2. Register a product.
3. Review product details and transaction history.
4. Login as Distributor.
5. Receive and update the product shipment.
6. Transfer the product to Retailer.
7. Login as Retailer.
8. Confirm final delivery.
9. Verify the product and review its history.

## 18. Project Information

| Attribute | Details |
|---|---|
| Project Name | SupplyChain Ledger |
| Repository | supply-chain-blockchain |
| Category | Blockchain / Supply Chain Management |
| Blockchain Framework | Hyperledger Fabric |
| Smart Contract Language | Go |
| Application Type | Web-Based Application |
| Execution Environment | Local Development Environment |

---


## 19. Project Contributor

**Anmol Jana**  
B.Tech, Third Year  
Computer Science and Engineering (Data Science) — CSEDS

**Under the Guidance of:**  
Dr. Rahul Koshti

---

## Acknowledgements

I would like to express my sincere gratitude to **Dr. Rahul Koshti** for his valuable guidance, support, and mentorship throughout this project.

I also acknowledge the Hyperledger Fabric community and the open-source developer community for providing the tools and documentation that supported the development of this project.

---

**SupplyChain Ledger — Bringing transparency and traceability to the supply chain through blockchain technology.**
