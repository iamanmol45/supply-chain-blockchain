package chaincode

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

const (
	ManufacturerMSP = "Org1MSP"
	DistributorMSP  = "Org2MSP"
	RetailerMSP     = "Org3MSP"

	StatusRegistered     = "Registered"
	StatusInTransit      = "InTransit"
	StatusDelayed        = "Delayed"
	StatusCustomsHold    = "CustomsHold"
	StatusOutForDelivery = "OutForDelivery"
	StatusDelivered      = "Delivered"

	maxProductNameLength = 200
	maxDescriptionLength = 2000
)

var productIDPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)

// SupplyChainContract manages manufacturer-to-retailer product custody.
type SupplyChainContract struct {
	contractapi.Contract
}

// Product stores the product record and its current supply-chain state.
// Organization fields contain trusted Fabric MSP IDs, not client-provided names.
type Product struct {
	ProductID         string `json:"ProductID"`
	ProductName       string `json:"ProductName"`
	Manufacturer      string `json:"Manufacturer"`
	Distributor       string `json:"Distributor"`
	Retailer          string `json:"Retailer"`
	Description       string `json:"Description"`
	ManufacturingDate string `json:"ManufacturingDate"`
	CurrentOwner      string `json:"CurrentOwner"`
	ShipmentStatus    string `json:"ShipmentStatus"`
	IsDelivered       bool   `json:"IsDelivered"`
	CreatedAt         string `json:"CreatedAt"`
	UpdatedAt         string `json:"UpdatedAt"`
}

// ProductHistoryEntry represents one committed state change for a product.
type ProductHistoryEntry struct {
	TxID      string   `json:"TxID"`
	Timestamp string   `json:"Timestamp"`
	IsDelete  bool     `json:"IsDelete"`
	Product   *Product `json:"Product,omitempty"`
}

// ProductVerification reports existence and the current ownership/shipment state.
type ProductVerification struct {
	Exists         bool   `json:"Exists"`
	ProductID      string `json:"ProductID"`
	CurrentOwner   string `json:"CurrentOwner"`
	ShipmentStatus string `json:"ShipmentStatus"`
	IsDelivered    bool   `json:"IsDelivered"`
}

// RegisterProduct creates a product. Only Org1MSP may register products.
func (s *SupplyChainContract) RegisterProduct(
	ctx contractapi.TransactionContextInterface,
	productID string,
	productName string,
	description string,
	manufacturingDate string,
) (*Product, error) {
	callerMSP, err := clientMSP(ctx)
	if err != nil {
		return nil, err
	}
	if callerMSP != ManufacturerMSP {
		return nil, fmt.Errorf("only %s may register products", ManufacturerMSP)
	}

	productID, err = validateProductID(productID)
	if err != nil {
		return nil, err
	}
	productName, err = validateText(productName, "product name", maxProductNameLength, true)
	if err != nil {
		return nil, err
	}
	description, err = validateText(description, "description", maxDescriptionLength, false)
	if err != nil {
		return nil, err
	}
	manufacturingDate, err = validateManufacturingDate(manufacturingDate)
	if err != nil {
		return nil, err
	}

	existing, err := ctx.GetStub().GetState(productID)
	if err != nil {
		return nil, fmt.Errorf("read product %q: %w", productID, err)
	}
	if existing != nil {
		return nil, fmt.Errorf("product %q already exists", productID)
	}

	now, err := transactionTime(ctx)
	if err != nil {
		return nil, err
	}

	product := &Product{
		ProductID:         productID,
		ProductName:       productName,
		Manufacturer:      ManufacturerMSP,
		Description:       description,
		ManufacturingDate: manufacturingDate,
		CurrentOwner:      ManufacturerMSP,
		ShipmentStatus:    StatusRegistered,
		CreatedAt:         now,
		UpdatedAt:         now,
	}
	if err := saveProduct(ctx, product); err != nil {
		return nil, err
	}

	return product, nil
}

// ReadProduct returns the current product state.
func (s *SupplyChainContract) ReadProduct(
	ctx contractapi.TransactionContextInterface,
	productID string,
) (*Product, error) {
	product, exists, err := loadProduct(ctx, productID)
	if err != nil {
		return nil, err
	}
	if !exists {
		return nil, fmt.Errorf("product %q does not exist", productID)
	}
	return product, nil
}

// TransferProduct advances custody only from Manufacturer to Distributor,
// then from Distributor to Retailer. The next organization is never caller input.
func (s *SupplyChainContract) TransferProduct(
	ctx contractapi.TransactionContextInterface,
	productID string,
) (*Product, error) {
	product, exists, err := loadProduct(ctx, productID)
	if err != nil {
		return nil, err
	}
	if !exists {
		return nil, fmt.Errorf("product %q does not exist", productID)
	}

	callerMSP, err := clientMSP(ctx)
	if err != nil {
		return nil, err
	}
	if !isSupplyChainMSP(callerMSP) {
		return nil, fmt.Errorf("MSP %q is not authorized to transfer products", callerMSP)
	}
	if product.IsDelivered {
		return nil, fmt.Errorf("product %q has already been delivered", product.ProductID)
	}
	if callerMSP != product.CurrentOwner {
		return nil, fmt.Errorf("MSP %q does not own product %q", callerMSP, product.ProductID)
	}

	switch callerMSP {
	case ManufacturerMSP:
		product.Distributor = DistributorMSP
		product.CurrentOwner = DistributorMSP
	case DistributorMSP:
		product.Retailer = RetailerMSP
		product.CurrentOwner = RetailerMSP
	default:
		return nil, fmt.Errorf("product %q has no transfer step after %s", product.ProductID, RetailerMSP)
	}

	product.ShipmentStatus = StatusInTransit
	product.UpdatedAt, err = transactionTime(ctx)
	if err != nil {
		return nil, err
	}
	if err := saveProduct(ctx, product); err != nil {
		return nil, err
	}
	return product, nil
}

// UpdateShipment changes a nonterminal status for the current owning organization.
func (s *SupplyChainContract) UpdateShipment(
	ctx contractapi.TransactionContextInterface,
	productID string,
	shipmentStatus string,
) (*Product, error) {
	product, exists, err := loadProduct(ctx, productID)
	if err != nil {
		return nil, err
	}
	if !exists {
		return nil, fmt.Errorf("product %q does not exist", productID)
	}

	callerMSP, err := clientMSP(ctx)
	if err != nil {
		return nil, err
	}
	if !isSupplyChainMSP(callerMSP) {
		return nil, fmt.Errorf("MSP %q is not authorized to update shipment status", callerMSP)
	}
	if callerMSP != product.CurrentOwner {
		return nil, fmt.Errorf("MSP %q does not own product %q", callerMSP, product.ProductID)
	}
	if product.IsDelivered {
		return nil, fmt.Errorf("product %q has already been delivered", product.ProductID)
	}
	if !isUpdateableShipmentStatus(shipmentStatus) {
		return nil, fmt.Errorf("unsupported shipment status %q", shipmentStatus)
	}

	product.ShipmentStatus = shipmentStatus
	product.UpdatedAt, err = transactionTime(ctx)
	if err != nil {
		return nil, err
	}
	if err := saveProduct(ctx, product); err != nil {
		return nil, err
	}
	return product, nil
}

// ConfirmDelivery marks final receipt. Only the retailer owning the product may
// confirm delivery.
func (s *SupplyChainContract) ConfirmDelivery(
	ctx contractapi.TransactionContextInterface,
	productID string,
) (*Product, error) {
	product, exists, err := loadProduct(ctx, productID)
	if err != nil {
		return nil, err
	}
	if !exists {
		return nil, fmt.Errorf("product %q does not exist", productID)
	}

	callerMSP, err := clientMSP(ctx)
	if err != nil {
		return nil, err
	}
	if callerMSP != RetailerMSP {
		return nil, fmt.Errorf("only %s may confirm delivery", RetailerMSP)
	}
	if product.CurrentOwner != RetailerMSP {
		return nil, fmt.Errorf("retailer does not own product %q", product.ProductID)
	}
	if product.IsDelivered {
		return nil, fmt.Errorf("product %q is already delivered", product.ProductID)
	}

	product.IsDelivered = true
	product.ShipmentStatus = StatusDelivered
	product.UpdatedAt, err = transactionTime(ctx)
	if err != nil {
		return nil, err
	}
	if err := saveProduct(ctx, product); err != nil {
		return nil, err
	}
	return product, nil
}

// GetProductHistory returns the ledger's committed modifications for a product.
func (s *SupplyChainContract) GetProductHistory(
	ctx contractapi.TransactionContextInterface,
	productID string,
) (history []ProductHistoryEntry, err error) {
	product, exists, err := loadProduct(ctx, productID)
	if err != nil {
		return nil, err
	}
	if !exists {
		return nil, fmt.Errorf("product %q does not exist", productID)
	}

	iterator, err := ctx.GetStub().GetHistoryForKey(product.ProductID)
	if err != nil {
		return nil, fmt.Errorf("get history for product %q: %w", product.ProductID, err)
	}
	defer func() {
		if closeErr := iterator.Close(); closeErr != nil && err == nil {
			history = nil
			err = fmt.Errorf("close history iterator for product %q: %w", product.ProductID, closeErr)
		}
	}()

	history = make([]ProductHistoryEntry, 0)
	for iterator.HasNext() {
		modification, nextErr := iterator.Next()
		if nextErr != nil {
			return nil, fmt.Errorf("read history for product %q: %w", product.ProductID, nextErr)
		}

		entry := ProductHistoryEntry{
			TxID:     modification.GetTxId(),
			IsDelete: modification.GetIsDelete(),
		}
		if timestamp := modification.GetTimestamp(); timestamp != nil {
			entry.Timestamp = timestamp.AsTime().UTC().Format(time.RFC3339Nano)
		}
		if len(modification.GetValue()) > 0 {
			var historicalProduct Product
			if err := json.Unmarshal(modification.GetValue(), &historicalProduct); err != nil {
				return nil, fmt.Errorf("decode history for product %q: %w", product.ProductID, err)
			}
			entry.Product = &historicalProduct
		}
		history = append(history, entry)
	}

	return history, nil
}

// VerifyProduct reports existence and the current ownership/shipment summary.
func (s *SupplyChainContract) VerifyProduct(
	ctx contractapi.TransactionContextInterface,
	productID string,
) (*ProductVerification, error) {
	productID, err := validateProductID(productID)
	if err != nil {
		return nil, err
	}
	product, exists, err := loadProduct(ctx, productID)
	if err != nil {
		return nil, err
	}
	result := &ProductVerification{
		Exists:    exists,
		ProductID: productID,
	}
	if exists {
		result.CurrentOwner = product.CurrentOwner
		result.ShipmentStatus = product.ShipmentStatus
		result.IsDelivered = product.IsDelivered
	}
	return result, nil
}

func loadProduct(
	ctx contractapi.TransactionContextInterface,
	productID string,
) (*Product, bool, error) {
	productID, err := validateProductID(productID)
	if err != nil {
		return nil, false, err
	}
	state, err := ctx.GetStub().GetState(productID)
	if err != nil {
		return nil, false, fmt.Errorf("read product %q: %w", productID, err)
	}
	if state == nil {
		return nil, false, nil
	}

	var product Product
	if err := json.Unmarshal(state, &product); err != nil {
		return nil, false, fmt.Errorf("decode product %q: %w", productID, err)
	}
	if product.ProductID != productID {
		return nil, false, fmt.Errorf("ledger key %q does not match product ID %q", productID, product.ProductID)
	}
	return &product, true, nil
}

func saveProduct(ctx contractapi.TransactionContextInterface, product *Product) error {
	state, err := json.Marshal(product)
	if err != nil {
		return fmt.Errorf("encode product %q: %w", product.ProductID, err)
	}
	if err := ctx.GetStub().PutState(product.ProductID, state); err != nil {
		return fmt.Errorf("write product %q: %w", product.ProductID, err)
	}
	return nil
}

func clientMSP(ctx contractapi.TransactionContextInterface) (string, error) {
	identity := ctx.GetClientIdentity()
	if identity == nil {
		return "", fmt.Errorf("client identity is unavailable")
	}
	mspID, err := identity.GetMSPID()
	if err != nil {
		return "", fmt.Errorf("get caller MSP ID: %w", err)
	}
	if mspID == "" {
		return "", fmt.Errorf("caller MSP ID is empty")
	}
	return mspID, nil
}

func transactionTime(ctx contractapi.TransactionContextInterface) (string, error) {
	timestamp, err := ctx.GetStub().GetTxTimestamp()
	if err != nil {
		return "", fmt.Errorf("get transaction timestamp: %w", err)
	}
	if timestamp == nil {
		return "", fmt.Errorf("transaction timestamp is unavailable")
	}
	if err := timestamp.CheckValid(); err != nil {
		return "", fmt.Errorf("validate transaction timestamp: %w", err)
	}
	return timestamp.AsTime().UTC().Format(time.RFC3339Nano), nil
}

func validateProductID(productID string) (string, error) {
	productID = strings.TrimSpace(productID)
	if !productIDPattern.MatchString(productID) {
		return "", fmt.Errorf("product ID must be 1-128 characters using letters, digits, dot, underscore, or hyphen")
	}
	return productID, nil
}

func validateText(value, field string, maxLength int, required bool) (string, error) {
	value = strings.TrimSpace(value)
	if !utf8.ValidString(value) {
		return "", fmt.Errorf("%s must be valid UTF-8", field)
	}
	if required && value == "" {
		return "", fmt.Errorf("%s is required", field)
	}
	if utf8.RuneCountInString(value) > maxLength {
		return "", fmt.Errorf("%s must be at most %d characters", field, maxLength)
	}
	return value, nil
}

func validateManufacturingDate(value string) (string, error) {
	value = strings.TrimSpace(value)
	if _, err := time.Parse("2006-01-02", value); err != nil {
		return "", fmt.Errorf("manufacturing date must use YYYY-MM-DD format: %w", err)
	}
	return value, nil
}

func isSupplyChainMSP(mspID string) bool {
	return mspID == ManufacturerMSP || mspID == DistributorMSP || mspID == RetailerMSP
}

func isUpdateableShipmentStatus(status string) bool {
	switch status {
	case StatusInTransit, StatusDelayed, StatusCustomsHold, StatusOutForDelivery:
		return true
	default:
		return false
	}
}
