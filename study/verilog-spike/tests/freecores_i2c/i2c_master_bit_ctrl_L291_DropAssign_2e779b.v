// Generated test. Before the last clock edge, dout must be 0.
`default_nettype wire
module kill_tb;
  reg clk = 0;
  reg rst;
  reg nReset;
  reg ena;
  reg [15:0] clk_cnt;
  reg [3:0] cmd;
  reg din;
  reg scl_i;
  reg sda_i;
  reg master_mode;
  reg [1:0] slave_cmd;
  reg sl_wait;
  wire cmd_ack;
  wire busy;
  wire al;
  wire dout;
  wire scl_o;
  wire scl_oen;
  wire sda_o;
  wire sda_oen;
  wire slave_adr_received;
  wire [7:0] slave_adr;
  wire cmd_slave_ack;
  wire slave_reset;
  i2c_master_bit_ctrl dut(.clk(clk), .rst(rst), .nReset(nReset), .ena(ena), .clk_cnt(clk_cnt), .cmd(cmd), .din(din), .scl_i(scl_i), .sda_i(sda_i), .master_mode(master_mode), .slave_cmd(slave_cmd), .sl_wait(sl_wait), .cmd_ack(cmd_ack), .busy(busy), .al(al), .dout(dout), .scl_o(scl_o), .scl_oen(scl_oen), .sda_o(sda_o), .sda_oen(sda_oen), .slave_adr_received(slave_adr_received), .slave_adr(slave_adr), .cmd_slave_ack(cmd_slave_ack), .slave_reset(slave_reset));
  task tick(input integer n); repeat (n) begin #5 clk = 1; #5 clk = 0; end endtask
  initial begin
    rst = 1'b0; nReset = 1'b0; ena = 1'b0; clk_cnt = 16'b0000000000000000; cmd = 4'b0000; din = 1'b0; scl_i = 1'b0; sda_i = 1'b0; master_mode = 1'b0; slave_cmd = 2'b00; sl_wait = 1'b0;
    tick(3);
    nReset = 1'b1; clk_cnt = 16'b1001000111000100;
    tick(1);
    scl_i = 1'b1;
    tick(1);
    scl_i = 1'b0;
    tick(1);
    ena = 1'b1;
    tick(2);
    ena = 1'b0; scl_i = 1'b1;
    tick(3);
    scl_i = 1'b0;
    tick(4);
    ena = 1'b1; scl_i = 1'b1;
    tick(1);
    ena = 1'b0; clk_cnt = 16'b1111011000111010; scl_i = 1'b0;
    tick(9);
    ena = 1'b1;
    tick(1);
    ena = 1'b0; clk_cnt = 16'b1101100100000011; scl_i = 1'b1;
    tick(2);
    scl_i = 1'b0;
    tick(1);
    nReset = 1'b0; scl_i = 1'b1;
    tick(1);
    nReset = 1'b1;
    #4 if (dout !== 1'b0) begin $display("FAIL: dout = %b, expected 0", dout); $fatal(1); end
    $display("PASS"); $finish;
  end
endmodule
