// Generated test. Before the last clock edge, wb_dat_o must be 00000000.
`default_nettype wire
module kill_tb;
  reg wb_clk_i = 0;
  reg wb_rst_i;
  reg arst_i;
  reg [2:0] wb_adr_i;
  reg [7:0] wb_dat_i;
  reg wb_we_i;
  reg wb_stb_i;
  reg wb_cyc_i;
  reg scl_pad_i;
  reg sda_pad_i;
  wire [7:0] wb_dat_o;
  wire wb_ack_o;
  wire wb_inta_o;
  wire scl_pad_o;
  wire scl_padoen_o;
  wire sda_pad_o;
  wire sda_padoen_o;
  i2c_master_top #(.ARST_LVL(0)) dut(.wb_clk_i(wb_clk_i), .wb_rst_i(wb_rst_i), .arst_i(arst_i), .wb_adr_i(wb_adr_i), .wb_dat_i(wb_dat_i), .wb_we_i(wb_we_i), .wb_stb_i(wb_stb_i), .wb_cyc_i(wb_cyc_i), .scl_pad_i(scl_pad_i), .sda_pad_i(sda_pad_i), .wb_dat_o(wb_dat_o), .wb_ack_o(wb_ack_o), .wb_inta_o(wb_inta_o), .scl_pad_o(scl_pad_o), .scl_padoen_o(scl_padoen_o), .sda_pad_o(sda_pad_o), .sda_padoen_o(sda_padoen_o));
  task tick(input integer n); repeat (n) begin #5 wb_clk_i = 1; #5 wb_clk_i = 0; end endtask
  initial begin
    wb_rst_i = 1'b0; arst_i = 1'b0; wb_adr_i = 3'b000; wb_dat_i = 8'b00000000; wb_we_i = 1'b0; wb_stb_i = 1'b0; wb_cyc_i = 1'b0; scl_pad_i = 1'b0; sda_pad_i = 1'b0;
    tick(3);
    wb_adr_i = 3'b111; wb_dat_i = 8'b01110010; wb_stb_i = 1'b1; wb_cyc_i = 1'b1;
    tick(1);
    arst_i = 1'b1; wb_adr_i = 3'b010; wb_dat_i = 8'b10000000; wb_we_i = 1'b1;
    tick(1);
    wb_adr_i = 3'b101; wb_dat_i = 8'b11010011;
    tick(1);
    wb_adr_i = 3'b100; wb_dat_i = 8'b00000100; wb_cyc_i = 1'b0; scl_pad_i = 1'b1;
    tick(1);
    wb_rst_i = 1'b1; wb_adr_i = 3'b001; wb_dat_i = 8'b11111111; sda_pad_i = 1'b1;
    tick(1);
    wb_rst_i = 1'b0; wb_adr_i = 3'b110; wb_dat_i = 8'b00000000; wb_we_i = 1'b0; wb_cyc_i = 1'b1; scl_pad_i = 1'b0; sda_pad_i = 1'b0;
    tick(1);
    wb_adr_i = 3'b111; wb_stb_i = 1'b0; wb_cyc_i = 1'b0;
    #4 if (wb_dat_o !== 8'b00000000) begin $display("FAIL: wb_dat_o = %b, expected 00000000", wb_dat_o); $fatal(1); end
    $display("PASS"); $finish;
  end
endmodule
