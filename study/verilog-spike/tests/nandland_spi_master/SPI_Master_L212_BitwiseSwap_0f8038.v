// Generated test. Before the last clock edge, o_RX_Byte must be 10000000.
`default_nettype wire
module kill_tb;
  reg i_Clk = 0;
  reg i_Rst_L;
  reg [7:0] i_TX_Byte;
  reg i_TX_DV;
  reg i_SPI_MISO;
  wire o_TX_Ready;
  wire o_RX_DV;
  wire [7:0] o_RX_Byte;
  wire o_SPI_Clk;
  wire o_SPI_MOSI;
  SPI_Master #(.SPI_MODE(3), .CLKS_PER_HALF_BIT(4)) dut(.i_Clk(i_Clk), .i_Rst_L(i_Rst_L), .i_TX_Byte(i_TX_Byte), .i_TX_DV(i_TX_DV), .i_SPI_MISO(i_SPI_MISO), .o_TX_Ready(o_TX_Ready), .o_RX_DV(o_RX_DV), .o_RX_Byte(o_RX_Byte), .o_SPI_Clk(o_SPI_Clk), .o_SPI_MOSI(o_SPI_MOSI));
  task tick(input integer n); repeat (n) begin #5 i_Clk = 1; #5 i_Clk = 0; end endtask
  initial begin
    i_Rst_L = 1'b0; i_TX_Byte = 8'b00000000; i_TX_DV = 1'b0; i_SPI_MISO = 1'b0;
    tick(4);
    i_Rst_L = 1'b1; i_TX_DV = 1'b1;
    tick(1);
    i_TX_Byte = 8'b10000000; i_TX_DV = 1'b0;
    tick(1);
    i_TX_Byte = 8'b10000001;
    tick(1);
    i_TX_Byte = 8'b10000000;
    tick(1);
    i_TX_Byte = 8'b00000001;
    tick(1);
    i_TX_Byte = 8'b11111111;
    tick(1);
    i_TX_Byte = 8'b00000000; i_SPI_MISO = 1'b1;
    tick(1);
    i_TX_Byte = 8'b10000000; i_SPI_MISO = 1'b0;
    tick(1);
    i_TX_Byte = 8'b00000000; i_SPI_MISO = 1'b1;
    tick(1);
    i_TX_DV = 1'b1;
    tick(1);
    i_TX_DV = 1'b0; i_SPI_MISO = 1'b0;
    #4 if (o_RX_Byte !== 8'b10000000) begin $display("FAIL: o_RX_Byte = %b, expected 10000000", o_RX_Byte); $fatal(1); end
    $display("PASS"); $finish;
  end
endmodule
